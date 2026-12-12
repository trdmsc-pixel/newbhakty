import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { extractBearerToken, getEnv, verifyOwnerJwt } from "../studioOsRoutes.js";

export async function isWebsiteAdmin(req: Request): Promise<boolean> {
  const jwt = extractBearerToken(req);
  if (jwt && (await verifyOwnerJwt(jwt)).ok) return true;
  const secret = getEnv("ADMIN_PASSWORD");
  const submitted = req.headers["x-admin-key"];
  if (!secret || typeof submitted !== "string" || submitted.length > 512) return false;
  const a = Buffer.from(secret), b = Buffer.from(submitted);
  return a.length === b.length && timingSafeEqual(a,b);
}
