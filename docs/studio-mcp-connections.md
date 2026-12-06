# Studio OS MCP connections

Manage incoming AI access in **Studio OS → Settings → MCP connections**. This is separate from the outgoing generation connections and the older Claude links. Copy the HTTPS MCP URL in Settings; no database key or Studio OS password belongs in the AI client's configuration.

Start the connection in the AI client, sign into Studio OS on its own domain, and grant the permissions wanted for that connection. Choose all offered permissions for a trusted client that should manage workspace and finance together. In Settings, reduce permissions or disconnect at any time. To add back a permission, run the authorization flow again. Disconnect stops future access; it cannot recall data already returned to the client.

- **ChatGPT:** on an eligible ChatGPT web account, open **Plugins → Add custom MCP server**, enter the URL, and choose OAuth. See [ChatGPT account requirements and setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- **Claude:** go to **Settings → Connectors → Add custom connector**, paste the URL, choose OAuth and use automatic registration. Leave an existing legacy link active until the new connection works if you want to migrate it. See [Claude connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **Gemini Web:** if **Settings → Connected Apps → Custom apps** is visible on your account, add the same MCP URL there and complete OAuth. See [Gemini custom app setup](https://support.google.com/gemini/answer/17209137). A compatible [Gemini CLI configuration](https://geminicli.com/docs/tools/mcp-server/) is another option.
- **Others:** use a remote Streamable HTTP client that supports OAuth 2.1, PKCE S256 and the server's client registration. A new hosted callback must be added as an exact URI by the Studio OS administrator. Never permit a wildcard callback.

Each connector sees only the tools it was granted. The connector is not a database browser: it does not expose credentials, unrestricted SQL, arbitrary tables, or hard deletes. Client-facing actions are not automatically granted with workspace writes.

### Invoice and Money permissions

- **Invoices:** read invoice details, create or edit drafts, and open the normal private invoice PDF preview. An issued invoice’s number, amounts, and client are not rewritten by the connector.
- **Issue and delivery:** separate permissions. Each tool provides a short-lived approval link. The owner reviews and confirms the exact invoice in Studio OS. For delivery, the owner also reviews the recipients, message and portal targets. Approving issue does not send anything.
- **Services and invoice settings:** list, add, edit, archive or restore services; read and update supported invoice defaults. Changing the live payment destination or numbering, importing old invoices and uploading branding files stays in the owner’s existing settings screen.
- **Money:** read FY reports, filter receipts, expenses, invoices, payments and allocations, and view recorded balance checkpoints. Save named report filters without changing the underlying money records.

Previously connected clients keep their existing access. Reauthorize against the same OAuth MCP URL to add the new permissions, then rescan tools in your AI client. The old URL-token Claude integration is unchanged.

## Deployment and checks

Apply the Studio MCP migrations through `20261254_studio_mcp_money_views.sql` to the existing Studio OS Supabase project before promoting the code. Run `node scripts/check-studio-mcp.mjs https://www.thechantingstudio.in` after Vercel is ready. This check does not sign in or access business records. Test new permission grants with synthetic records before issuing or delivering a real invoice.
