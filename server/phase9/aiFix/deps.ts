export { extractBearerToken, getServiceSupabase, verifyOwnerJwt } from "../../studioOsRoutes.js";
/** Logs what kind of error it was, never its content: messages can hold prompt text or addresses. */
export const logErrorSafe = (where: string, e: any) => console.error(`[${where}]`, String(e?.code || e?.name || "error").slice(0, 60));
