import React, { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { postToPremiere } from "./premiereBridge";
import { isOwnerEmail } from "./studioAccess";
import { StudioOSProvider, useStudioOS } from "./StudioOSContext";
import { WorkspaceScreen } from "./screens/WorkspaceScreen";
import { TABLE_COLOUR_IDS, TABLE_COLOUR_KEY, type TableColour, FX_PREFS, STUDIO_THEME_IDS, DEFAULT_THEME, ThemeCtx, ThemeSwitch, useFxQuality, useThemeFont, useStoredFlag, useStoredString, type FxPref, type ThemeId } from "./aura";
import { MotionConfig } from "motion/react";
import "./studio-os.css";
import "./themes.css";
import "./cutroom.css";
import "./liquid-glass.css";
import "./theme-fx.css";
import "./prism.css";
import "./signal.css";
import "./cutting.css";
import "./callboard.css";
import "./premiere-workspace.css";

async function allowed(email?: string | null) {
  if (!email || !supabase) return false;
  if (isOwnerEmail(email)) return true;
  return Boolean((await supabase.rpc("studio_os_whoami")).data?.ok);
}

function WorkspacePanel({ logout }: { logout: () => void }) {
  const { darkMode, toggleDarkMode, toasts } = useStudioOS();
  const [aura, toggleAura] = useStoredFlag("tcs_studio_os_aura");
  const [theme, setTheme] = useStoredString<ThemeId>("tcs_studio_os_theme", DEFAULT_THEME, STUDIO_THEME_IDS);
  useThemeFont(theme);
  const [tableColour, setTableColour] = useStoredString<TableColour>(TABLE_COLOUR_KEY, "graphite", TABLE_COLOUR_IDS);
  const [fx, setFx] = useStoredString<FxPref>("tcs_studio_os_fx", "auto", FX_PREFS);
  const {level,reason}=useFxQuality(fx);
  return <ThemeCtx.Provider value={{dark:darkMode,aura,theme,toggleDark:toggleDarkMode,toggleAura,setTheme,tableColour,setTableColour,fx,setFx,fxLevel:level,fxReason:reason,allowPrism:true}}>
    <MotionConfig reducedMotion="user">
      <div data-sos-theme={theme} data-sos-tint={theme === "cutting" ? tableColour : undefined} data-sos-fx={level} className={`studio-os-root sos-premiere ${darkMode ? "studio-os-dark" : ""}`}>
        <div className="sos-panel sos-premiere-panel">
          <div className="sos-premiere-account"><ThemeSwitch size="sm" /><button type="button" onClick={logout}>Sign out</button></div>
          <WorkspaceScreen workspaceOnly />
          {toasts.length > 0 && <div className="sos-premiere-toasts" role="status">{toasts.slice(-2).map(t=><div key={t.id}>{t.message}</div>)}</div>}
        </div>
      </div>
    </MotionConfig>
  </ThemeCtx.Provider>;
}

export default function PremiereWorkspaceApp() {
  const [status,setStatus]=useState<"checking"|"signed-out"|"allowed">("checking");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    postToPremiere({type:"workspace-app-ready"});
    if (!supabase) {setStatus("signed-out");setError("Workspace sign-in is not configured.");return;}
    let mounted=true, revision=0;
    const check=async(email?:string|null)=>{
      const n=++revision;
      const ok=await allowed(email).catch(()=>false);
      if(mounted&&n===revision){
        setStatus(ok?"allowed":"signed-out");
        if(email&&!ok)setError("This account does not have Studio OS team access.");
      }
    };
    void supabase.auth.getSession().then(({data})=>check(data.session?.user.email)).catch(()=>check());
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_,session)=>{setTimeout(()=>{if(mounted) void check(session?.user.email);},0);});
    return ()=>{mounted=false;subscription.unsubscribe();};
  },[]);
  const logIn=async(e:React.FormEvent)=>{
    e.preventDefault(); if(!supabase||busy)return;
    setBusy(true);setError("");
    try{
      const {data,error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
      if(error||!data.user)throw Error(error?.message||"Sign-in failed.");
      setPassword("");
    }catch(err){setError(err instanceof Error ? err.message:"Sign-in failed.");}
    finally{setBusy(false);}
  };
  if(status==="checking")return <div className="sos-premiere-signin" role="status">Checking Studio OS sign-in…</div>;
  if(status==="signed-out")return <div className="sos-premiere-signin"><form className="sos-card" onSubmit={logIn}>
    <h1>Studio OS Workspace</h1><p>Use your Studio OS team account.</p>
    <label>Email<input autoComplete="username" type="email" required value={email} onChange={e=>setEmail(e.target.value)} /></label>
    <label>Password<input autoComplete="current-password" type="password" required value={password} onChange={e=>setPassword(e.target.value)} /></label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={busy}>{busy?"Signing in…":"Sign in"}</button>
  </form></div>;
  return <StudioOSProvider workspaceOnly><WorkspacePanel logout={()=>{void supabase?.auth.signOut();}} /></StudioOSProvider>;
}
