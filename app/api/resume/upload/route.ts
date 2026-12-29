/**
 * app/api/resume/upload/route.ts
 *
 * Handles resume file uploads (PDF or DOCX).
 * Flow:
 *   1. Parse multipart form: { file, userid }
 *   2. Extract raw text using pdf-parse (PDF) or mammoth (DOCX)
 *   3. Ask the model for structured fields: role, level, skills[], summary
 *   4. Upsert row into MySQL user_resumes table
 *   5. Return parsed resume data to client
 */

// pdf-parse reads test fixtures at require-time — must run in Node.js runtime
export const runtime = "nodejs";

import { auth, currentUser } from "@clerk/nextjs/server";
import { upsertUserResume, getOrCreateUser } from "@/lib/db-queries";
import { generateText } from "@/lib/llm";
import { logger } from "@/lib/logger";

async function extractResumeFields(resumeText: string): Promise<string> {
  return generateText(
    [
      {
        role: "user",
        content: `You are a resume parser. Extract structured information from the resume text below.
Return ONLY a valid JSON object with these exact fields — no markdown, no extra text:
{
  "role": "candidate's current or most recent job title, or target role if stated",
  "experience_level": "one of exactly: junior, mid, senior",
  "skills": ["array", "of", "technical", "skills", "mentioned", "in", "resume"],
  "summary": "2-3 sentence professional summary of the candidate"
}

Resume text:
${resumeText.substring(0, 8000)}`,
      },
    ],
    { temperature: 0.1, maxTokens: 1024 }
  );
}

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

export async function POST(request: Request): Promise<Response> {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const userid = formData.get("userid") as string | null;

    if (!file || !userid) {
      return Response.json(
        { success: false, error: "Missing file or userid" },
        { status: 400 }
      );
    }

    // Require an authenticated session matching the claimed userid —
    // upsertUserResume/upsertResumeVector trust this value verbatim.
    const { userId: authUserId } = await auth();
    if (!authUserId || authUserId !== userid) {
      return Response.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Ensure the user row exists before writing user_resumes — the Clerk
    // webhook that syncs new users into MySQL can lag or be missed,
    // otherwise the FK constraint on user_resumes.user_id fails.
    const clerkUser = await currentUser();
    await getOrCreateUser({
      id: userid,
      name:
        clerkUser?.firstName || clerkUser?.username
          ? `${clerkUser.firstName ?? ""} ${clerkUser.lastName ?? ""}`.trim() ||
            clerkUser.username!
          : "User",
      email: clerkUser?.emailAddresses?.[0]?.emailAddress ?? `${userid}@temp.com`,
    });

    if (file.size > MAX_FILE_SIZE) {
      return Response.json(
        { success: false, error: "File too large. Maximum size is 5MB." },
        { status: 400 }
      );
    }

    const mimeType = file.type;
    const fileName = file.name;
    const buffer = Buffer.from(await file.arrayBuffer());

    // ── Step 1: Extract raw text ─────────────────────────────────────────────
    let rawText: string;

    if (
      mimeType === "application/pdf" ||
      fileName.toLowerCase().endsWith(".pdf")
    ) {
      // pdf-parse v1 exports a plain CJS function — require() is reliable here
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfParse = require("pdf-parse");
      const data = await pdfParse(buffer);
      rawText = data.text;
    } else if (
      mimeType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      fileName.toLowerCase().endsWith(".docx")
    ) {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer });
      rawText = result.value;
    } else {
      return Response.json(
        { success: false, error: "Unsupported file type. Please upload a PDF or DOCX." },
        { status: 400 }
      );
    }

    if (!rawText || rawText.trim().length < 50) {
      return Response.json(
        { success: false, error: "Could not extract text from the file. Please ensure it is a valid resume." },
        { status: 422 }
      );
    }

    logger.info(`[Resume] Extracted ${rawText.length} characters from ${fileName}`);

    // ── Step 2: Structured extraction ────────────────────────────────
    const extractedJson = await extractResumeFields(rawText);

    let parsedRole: string | null = null;
    let parsedLevel: string | null = null;
    let parsedSkills: string[] = [];
    let parsedSummary: string | null = null;

    try {
      const parsed = JSON.parse(extractedJson);
      parsedRole = parsed.role ?? null;
      parsedLevel = ["junior", "mid", "senior"].includes(parsed.experience_level)
        ? parsed.experience_level
        : null;
      parsedSkills = Array.isArray(parsed.skills) ? parsed.skills : [];
      parsedSummary = parsed.summary ?? null;
    } catch {
      logger.warn("[Resume] The model returned invalid JSON for extraction, using null values");
    }

    // ── Step 3: Upsert into MySQL ─────────────────────────────────────────────
    const savedResume = await upsertUserResume({
      user_id: userid,
      raw_text: rawText,
      parsed_role: parsedRole,
      parsed_level: parsedLevel,
      parsed_skills: parsedSkills,
      parsed_summary: parsedSummary,
      file_name: fileName,
    });

    logger.info(`[Resume] Successfully processed resume for user: ${userid}`);

    return Response.json({
      success: true,
      resume: {
        parsedRole: savedResume.parsed_role,
        parsedLevel: savedResume.parsed_level,
        parsedSkills: savedResume.parsed_skills ?? [],
        parsedSummary: savedResume.parsed_summary,
        fileName: savedResume.file_name,
        updatedAt: savedResume.updated_at,
      },
    });
  } catch (error) {
    logger.error("[Resume] Upload error:", error);
    return Response.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to process resume. Please try again.",
      },
      { status: 500 }
    );
  }
}
