import { AIUnavailableError, type AIProvider, type AIImageInput } from "../types.js";

export const STUDIO_GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export function studioGemmaConfig(env: NodeJS.ProcessEnv = process.env) {
  const account = (env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const token = (env.CLOUDFLARE_API_TOKEN || "").trim();
  return /^[0-9a-f]{32}$/i.test(account) && /^[\w.-]{20,300}$/.test(token) ? { account, token } : null;
}
export class StudioGemmaError extends AIUnavailableError {
  constructor(public readonly code: "setup" | "access" | "quota" | "timeout" | "provider" | "response" | "length" | "image") {
    super(({setup:"Gemma is not configured.",access:"Cloudflare denied model access.",quota:"Cloudflare quota or rate limit reached.",timeout:"Cloudflare did not reply in time.",provider:"Cloudflare could not complete the request.",response:"Gemma returned no usable answer.",length:"Gemma reached the answer limit.",image:"This image cannot be processed by Gemma."})[code]);
  }
}
export function createStudioGemmaProvider(config: NonNullable<ReturnType<typeof studioGemmaConfig>>, http = fetch): AIProvider {
  async function call(system:string,user:string,maxTokens:number, schema?:Record<string,unknown>,images:AIImageInput[] = []) {
    if (images.length > 4 || images.some(i => !["image/png","image/jpeg","image/webp"].includes(i.mimeType) || !/^[A-Za-z0-9+/=\r\n]+$/.test(i.base64)) || images.reduce((a,b)=>a+b.base64.length,0)>8_000_000) throw new StudioGemmaError("image");
    const content = images.length ? [
      {type:"text",text:user},
      ...images.map(i=>({type:"image_url",image_url:{url:"data:"+i.mimeType+";base64,"+i.base64}})),
    ] : user;
    let response: Response;
    try {
      response = await http("https://api.cloudflare.com/client/v4/accounts/"+config.account+"/ai/v1/chat/completions", {
        method:"POST", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(28_000),
        headers: {Authorization:"Bearer "+config.token,"Content-Type":"application/json",Accept:"application/json"},
        body:JSON.stringify({
          model:STUDIO_GEMMA_MODEL, store:false, temperature:0.18, stream:false,
          max_completion_tokens:Math.min(4096,Math.max(320,maxTokens)),
          chat_template_kwargs:{enable_thinking:false},
          ...(schema?{response_format:{type:"json_object"}}:{}),
          messages:[{role:"system",content:schema?system+"\nReturn JSON matching this schema: "+JSON.stringify(schema):system},{role:"user",content}],
        }),
      });
    } catch (e) {
      throw new StudioGemmaError(e instanceof Error && /^(Abort|Timeout)Error$/.test(e.name)?"timeout":"provider");
    }
    if (!response.ok) throw new StudioGemmaError(response.status===429?"quota":response.status===401||response.status===403?"access":"provider");
    const payload = await response.json().catch(()=>null);
    const choice = payload?.choices?.[0];
    if(choice?.finish_reason==="length")throw new StudioGemmaError("length");
    const answer=choice?.message?.content;
    const clean=typeof answer==="string"?answer.replace(/<think>[\s\S]*?<\/think>/gi,"").trim():"";
    if(!clean||/<think>/i.test(clean))throw new StudioGemmaError("response");
    return clean;
  }
  return {name:"gemma",model:STUDIO_GEMMA_MODEL,
    completeJSON:r=>call(r.system,r.user,Math.max(1536,r.maxTokens??2300),r.jsonSchema,r.images),
    completeText:r=>call(r.system,r.user,Math.max(1536,r.maxTokens??2000),undefined,r.images),
  };
}
