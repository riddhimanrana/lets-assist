import { importResponse, readImportUpload } from "../upload";

export async function POST(request: Request) {
  try {
    const result = await readImportUpload(request);
    if (result instanceof Response) return result;
    return importResponse({ success: true, review: result.prepared.review });
  } catch {
    return importResponse(
      {
        success: false,
        error: "Couldn’t review this file. Check the file and try again.",
      },
      400,
    );
  }
}
