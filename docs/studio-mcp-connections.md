# Studio OS MCP connections

Manage incoming AI access in **Studio OS → Settings → MCP connections**. This is separate from the outgoing generation connections and the older Claude links. Copy the HTTPS MCP URL in Settings; no database key or Studio OS password belongs in the AI client's configuration.

Start the connection in the AI client, sign into Studio OS on its own domain, and grant the permissions wanted for that connection. Choose all offered permissions for a trusted client that should manage workspace and finance together. In Settings, reduce permissions or disconnect at any time. To add back a permission, run the authorization flow again. Disconnect stops future access; it cannot recall data already returned to the client.

- **ChatGPT:** on an eligible ChatGPT web account, open **Plugins → Add custom MCP server**, enter the URL, and choose OAuth. See [ChatGPT account requirements and setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- **Claude:** go to **Settings → Connectors → Add custom connector**, paste the URL, choose OAuth and use automatic registration. Leave an existing legacy link active until the new connection works if you want to migrate it. See [Claude connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **Gemini Web:** if **Settings → Connected Apps → Custom apps** is visible on your account, add the same MCP URL there and complete OAuth. See [Gemini custom app setup](https://support.google.com/gemini/answer/17209137). A compatible [Gemini CLI configuration](https://geminicli.com/docs/tools/mcp-server/) is another option.
- **Others:** use a remote Streamable HTTP client that supports OAuth 2.1, PKCE S256 and the server's client registration. A new hosted callback must be added as an exact URI by the Studio OS administrator. Never permit a wildcard callback.

Each connector sees only the tools it was granted. The connector is not a database browser: it does not expose credentials, integration configuration, unrestricted SQL, arbitrary tables, or hard deletes. Client-facing actions are not automatically granted with workspace writes.

## Deployment and checks

Apply `20261252_studio_mcp_access.sql` to the existing Studio OS Supabase project before promoting the code. The migration creates separate service-only OAuth tables; it does not change entries, invoices or legacy Claude tokens. Run `node scripts/check-studio-mcp.mjs https://www.thechantingstudio.in` after Vercel is ready. This check does not sign in or access business records. Test a new client with workspace read first and verify that disconnect removes access.
