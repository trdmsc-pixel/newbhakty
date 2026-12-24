-- The three daily jobs were started by Vercel. The database starts them now, on any host, like the Gmail and push jobs. Times are UTC.
select cron.schedule('studio-os-brief', '0 2 * * *', $job$select public.studio_os_call_cron('/api/cron/brief');$job$);
select cron.schedule('studio-os-forecast', '45 3 * * *', $job$select public.studio_os_call_cron('/api/cron/forecast');$job$);
select cron.schedule('studio-os-backup', '30 21 * * *', $job$select public.studio_os_call_cron('/api/cron/backup');$job$);
