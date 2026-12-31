import { countryCode, countryName } from "./server/website/country.js";
import express from "express";
import path from "path";
import dotenv from "dotenv";
import { registerStudioOSRoutes } from "./server/studioOsRoutes.js";
import { registerOwnerPlannerRoutes } from "./server/planner/ownerPlanner.js";
import { registerPhase3Routes } from "./server/phase3/routes.js";
import { registerPhase4Routes } from "./server/phase4/routes.js";
import { registerPhase5Routes } from "./server/phase5/routes.js";
import { registerMailRoutes } from "./server/phase6/mail.js";
import { registerCopilotRoutes } from "./server/phase7/copilot.js";
import { registerClientRoutes } from "./server/phase8/clients.js";
import { registerMediaRoutes, registerMediaUploadRoutes, uploadSiteMedia } from "./server/media.js";
import { registerAiAssistRoutes } from "./server/phase9/aiAssist.js";
import { registerAiMediaRoutes } from "./server/phase9/aiMedia.js";
import { registerMailScanRoutes } from "./server/phase9/mailScan.js";
import { registerClaudeMcpRoutes } from "./server/phase9/claudeMcp.js";
import { registerMcpAccessRoutes } from "./server/phase9/mcpAccess.js";
import { registerAiFixRoutes } from "./server/phase9/aiFix/routes.js";
import { registerMcpInvoiceApprovalRoutes } from "./server/phase9/mcpInvoices.js";
import { registerMcpAuthRoutes } from "./server/phase9/mcpAuth.js";
import { registerPromptGenerateRoutes } from "./server/phase9/promptGenerate.js";
import { registerPushRoutes } from "./server/pushRoutes.js";
import { registerAndroidPushRoutes } from "./server/androidPush.js";
import { registerEditSuiteRoutes } from "./server/editSuite/routes.js";
import { registerCalendarRoutes } from "./server/calendar/routes.js";
import { registerConnectorRoutes } from "./server/connectors/routes.js";
import { registerStudioDriveRoutes } from "./server/phase9/drive.js";
import { registerMcpModelRoutes } from "./server/phase9/mcpModels.js";
import { registerPremiereEditCatalog } from "./server/phase9/premiereEditCatalog.js";
import { registerPremierePrivateEdit } from "./server/phase9/premierePrivateEdit.js";
import { registerPortalNotifyRoutes } from "./server/phase9/portalNotify.js";
import { registerWebsiteFunnel } from "./server/website/funnel.js";
import { isWebsiteAdmin } from "./server/website/adminAccess.js";
import { registerLeadRoutes } from "./server/website/lead.js";
import { registerAssetRoutes } from "./server/website/assets.js";
import { registerDriveRoutes } from "./server/website/drive.js";
import { registerInvoiceRoutes } from "./server/website/invoiceNotify.js";
import { registerAdminCopilotRoutes } from "./server/website/adminCopilot.js";
import { registerWebsiteMcp } from "./server/website/mcp.js";
import { registerAdminPublish } from "./server/website/adminPublish.js";
import { registerFileRoutes } from "./server/files/routes.js";
import { registerPublicPages } from "./server/website/publicPages.js";
import { loadHostSecrets } from "./server/hostSecrets.js";
import { attachDatabase, registerDatabaseRoutes, useDatabase } from "./server/database.js";

// Load environment variables
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config();

// Helper to safely read server environment variables with error catching and validation
const getEnvVariable = (key: string): string => {
  try {
    if (typeof process === "undefined" || !process.env) {
      console.warn(`process.env is undefined. Cannot read key: ${key}`);
      return "";
    }
    const val = process.env[key];
    if (val === undefined || val === null) {
      return "";
    }
    if (typeof val !== "string") {
      console.warn(`Environment variable ${key} is malformed: expected string, got ${typeof val}`);
      return "";
    }
    let result = val.trim();
    if (result.startsWith("http://") || result.startsWith("https://")) {
      result = result.replace(/\/+$/, "");
    }
    return result;
  } catch (err) {
    console.error(`Unhandled error while accessing environment variable ${key}:`, err);
    return "";
  }
};

const app = express();
// Behind the host's proxy, req.ip must be the visitor, not the proxy.
app.set("trust proxy", 1);
app.disable("x-powered-by");
useDatabase(app); // before anything reads a request body
app.use((req, res, next) => {
  if (req.body) {
    next();
  } else {
    express.json({ limit: "100mb" })(req, res, next);
  }
});



  // ----------------------------------------------------
  // API ROUTE: ANALYTICS LOGGER (UNSUSPICIOUS PATHS FOR ADBLOCK BYPASS)
  // ----------------------------------------------------
  const serverAnalyticsLogs: any[] = [];
  const mockOperationsProgress = new Map<string, number>();

  const logTelemetryEvent = (req: any, res: any) => {
    try {
      const { id, eventType, actionName, metadata, timestamp, source_page } = req.body;
      const event = {
        id: id || `evt-srv-${Date.now()}`,
        eventType: eventType || "click",
        actionName: actionName || "unknown",
        metadata: metadata || {},
        source_page: source_page || "ai_production",
        timestamp: timestamp || new Date().toISOString()
      };
      serverAnalyticsLogs.unshift(event);
      if (serverAnalyticsLogs.length > 1000) {
        serverAnalyticsLogs.pop();
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  };

  const getTelemetryBoard = async (req: any, res: any) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (!await isWebsiteAdmin(req)) return res.status(401).json({ error: "Admin sign-in required." });
      res.json({ logs: serverAnalyticsLogs });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  };

  const clearTelemetryBoard = async (req: any, res: any) => {
    try {
      if (!await isWebsiteAdmin(req)) return res.status(401).json({ error: "Admin sign-in required." });
      serverAnalyticsLogs.length = 0;
      res.json({ success: true, message: "Server analytics logs cleared" });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  };

  app.post("/api/session-telemetry", logTelemetryEvent);
  app.get("/api/telemetry-board", getTelemetryBoard);
  app.delete("/api/telemetry-board", clearTelemetryBoard);

  // Legacy aliases
  app.post("/api/analytics/log", logTelemetryEvent);
  app.get("/api/analytics/board", getTelemetryBoard);
  app.delete("/api/analytics/board", clearTelemetryBoard);

  // ----------------------------------------------------
  // API ROUTE: VISITOR GEOLOCATION (EDGE SYNC)
  // ----------------------------------------------------
  const getGeoLocation = (req: any, res: any) => {
    try {
      const rawCity = req.headers["x-vercel-ip-city"] as string;
      const rawRegion = req.headers["x-vercel-ip-country-region"] as string;
      const rawCountry = req.headers["x-vercel-ip-country"] as string;

      const decodeHeader = (val: string | undefined, fallback: string): string => {
        if (!val) return fallback;
        try {
          return decodeURIComponent(val);
        } catch (e) {
          return val;
        }
      };

      res.json({
        city: decodeHeader(rawCity, "Unknown City"),
        region: decodeHeader(rawRegion, "Unknown Region"),
        country: decodeHeader(rawCountry, countryName(countryCode(req.query.tz)) || "Unknown Country")
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to determine geolocation parameters" });
    }
  };

  app.get("/api/edge-sync", getGeoLocation);
  app.get("/api/locate", getGeoLocation); // Legacy alias

  // ----------------------------------------------------
  // API ROUTE: SITE MEDIA UPLOAD (GitHub "media" branch, stable /api/media URLs)
  // ----------------------------------------------------
  app.use("/api/media-upload", async (req, res, next) => {
    try { if (await isWebsiteAdmin(req)) return next(); } catch { /* answered below */ }
    res.status(401).json({ error: "Admin sign-in required." });
  });
  app.post("/api/media-upload", async (req, res) => {
    try {
      const { fileName, fileType, fileData } = req.body;
      if (!fileName || !fileData) {
        return res.status(400).json({ error: "fileName and fileData are required fields." });
      }

      // Strip base64 prefix
      let base64Content = fileData;
      if (fileData.includes(";base64,")) {
        base64Content = fileData.split(";base64,").pop();
      }

      // Site media is committed to the GitHub "media" branch and served via the
      // stable /api/media/<file> route (redirects to the file on GitHub).
      const url = await uploadSiteMedia(String(fileName), base64Content);
      return res.json({ url, success: true });
    } catch (err: any) {
      console.error("Media upload error:", err);
      return res.status(500).json({ error: err.message || "Failed to upload the file." });
    }
  });

  // ----------------------------------------------------
  // API ROUTE: AI VIDEO GENERATION
  // ----------------------------------------------------
  app.post("/api/generate-video", async (req, res) => {
    try {
      const { prompt } = req.body;
      if (!prompt || prompt.trim().length === 0) {
        return res.status(400).json({ error: "Prompt is required." });
      }

      const mockOpName = `models/veo-3.1-lite-generate-preview/operations/mock-${Date.now()}`;
      mockOperationsProgress.set(mockOpName, 0);
      return res.json({ operationName: mockOpName, taskId: mockOpName });
    } catch (err: any) {
      console.error("AI Video Generation Error:", err);
      res.status(500).json({ error: err.message || "Failed to start AI Video generation." });
    }
  });

  app.all("/api/video-status", async (req, res) => {
    try {
      const operationName = (req.body?.operationName || req.query?.operationName || req.query?.taskId || req.body?.taskId) as string;
      if (!operationName) {
        return res.status(400).json({ error: "operationName or taskId is required in queries." });
      }

      const currentProg = mockOperationsProgress.get(operationName) || 0;
      if (currentProg >= 3) {
        return res.json({ 
          done: true, 
          status: "completed", 
          videoUrl: `/api/video-get?operationName=${encodeURIComponent(operationName)}`,
          tags: ["Fluid Simulation", "Quantum Particle", "Veo AI"]
        });
      } else {
        mockOperationsProgress.set(operationName, currentProg + 1);
        return res.json({ done: false, status: "processing" });
      }
    } catch (err: any) {
      console.error("AI Video Status Error:", err);
      res.status(500).json({ error: err.message || "Failed to retrieve operation status." });
    }
  });

  app.get("/api/video-get", async (req, res) => {
    try {
      const operationName = req.query.operationName as string;
      if (!operationName) {
        return res.status(400).send("Operation name is required.");
      }

      const stockAssets = [
        "https://assets.mixkit.co/videos/preview/mixkit-particle-glowing-fluid-background-48280-large.mp4",
        "https://assets.mixkit.co/videos/preview/mixkit-wave-looping-glowing-underwater-science-background-48282-large.mp4",
        "https://assets.mixkit.co/videos/preview/mixkit-organic-liquid-gold-floating-fluid-bubbles-48283-large.mp4",
        "https://assets.mixkit.co/videos/preview/mixkit-flowing-sand-particles-and-glowing-gold-lines-48281-large.mp4"
      ];
      const idx = operationName.length % stockAssets.length;
      const fallbackUrl = stockAssets[idx];

      const videoRes = await fetch(fallbackUrl);
      const arrayBuffer = await videoRes.arrayBuffer();
      res.setHeader("Content-Type", "video/mp4");
      return res.send(Buffer.from(arrayBuffer));
    } catch (err: any) {
      console.error("AI Video Download Proxy Error:", err);
      res.status(500).send(err.message || "Failed to proxy stream generated video.");
    }
  });

  registerStudioOSRoutes(app);
  registerOwnerPlannerRoutes(app);
  registerPhase3Routes(app);
  registerPhase4Routes(app);
  registerPhase5Routes(app);
  registerMailRoutes(app);
  registerCopilotRoutes(app);
  registerClientRoutes(app);
  registerMediaRoutes(app);
  registerMediaUploadRoutes(app);
  registerAiAssistRoutes(app);
  registerAiMediaRoutes(app);
  registerMailScanRoutes(app);
  registerMcpAccessRoutes(app);
  registerAiFixRoutes(app);
  registerMcpInvoiceApprovalRoutes(app);
  registerClaudeMcpRoutes(app);
  registerMcpAuthRoutes(app);
  registerPromptGenerateRoutes(app);
  registerPushRoutes(app);
  registerAndroidPushRoutes(app);
  registerStudioDriveRoutes(app);
  registerCalendarRoutes(app);
  registerConnectorRoutes(app);
  registerEditSuiteRoutes(app);
  registerMcpModelRoutes(app);
  registerPremiereEditCatalog(app);
  registerPremierePrivateEdit(app);
  registerPortalNotifyRoutes(app);
  registerLeadRoutes(app);
  registerWebsiteFunnel(app);
  registerAssetRoutes(app);
  registerDriveRoutes(app);
  registerInvoiceRoutes(app);
  registerAdminCopilotRoutes(app);
  registerAdminPublish(app);
  registerWebsiteMcp(app);
  registerFileRoutes(app);
  registerDatabaseRoutes(app);

  // Serve static UI assets or run Vite middleware
async function startServer() {
  const PORT = process.env.PORT || 3000; // the host picks the port (a number or a socket path)
  // The built server lives in dist, wherever the host starts it from.
  const built = typeof __dirname === "string" && path.basename(__dirname) === "dist";
  if (built) process.env.NODE_ENV ||= "production";
  if (process.env.NODE_ENV === "production") loadHostSecrets();
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = built ? __dirname : path.join(process.cwd(), "dist");
    app.use("/api", (_req, res) => { res.status(404).json({ error: "Not found." }); });
    registerPublicPages(app, distPath);
  }

  const ready = () => console.log(`Server running on port ${PORT}`);
  const server = Number.isNaN(Number(PORT)) ? app.listen(PORT as string, ready) : app.listen(Number(PORT), "0.0.0.0", ready);
  attachDatabase(server);
}

if (!process.env.VERCEL) {
  startServer();
}

export { app };
