/** Nova as an editor: what the screen and the server both need to know. */
export type Place = "cloud" | "mac";
export const PLACES: Record<Place, string> = { cloud: "Cloud computer", mac: "This Mac" };
/** Raw footage, assets and references together. OpenAI gives no number for the space on Nova's computer, so these are ours to change. */
export const CLOUD_WARN = 5e9, CLOUD_MOST = 20e9;
export const room = (bytes: number): "fine" | "tight" | "over" => (bytes > CLOUD_MOST ? "over" : bytes > CLOUD_WARN ? "tight" : "fine");
/** After this long without a sign of Nova, the owner is told and can choose again. */
export const LATE_MS = 10 * 60_000;
export const ASK_NOVA =
  "Use the Studio OS plugin. Watch for edit.requested and edit.decided and keep watching. When an edit is requested, read the order, check that you can work in the place it names, and send me a plan in Studio OS. Wait for my approval there. After I approve, make the edit following the order's rules, report progress, check the result, and return the files to the same order. If you cannot do it in the named place, say why and do not switch to another one.";
/** The place that will really be used: footage that is too large for the cloud goes to the Mac. */
export const placeOf = (wanted: Place | undefined, bytes: number): Place => (wanted === "mac" || room(bytes) === "over" ? "mac" : "cloud");
