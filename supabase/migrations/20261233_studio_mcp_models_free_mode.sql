-- Models that can run without credits on the MCP: Higgsfield "Unlimited", PixVerse "Relax" (off-peak).
alter table public.studio_mcp_models add column if not exists free_mode text check (free_mode in ('unlimited', 'relax'));
