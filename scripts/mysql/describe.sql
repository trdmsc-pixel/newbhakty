-- Reads the table structure from a Postgres copy of the database as one JSON document (no rows, no access rules).
select jsonb_pretty(jsonb_object_agg(c.relname, jsonb_build_object(
 'columns',(select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',attname,'type',format_type(atttypid,atttypmod),'notNull',nullif(attnotnull,false),
   'default',case when attgenerated='' then pg_get_expr(adbin,adrelid) end,'generated',case when attgenerated<>'' then pg_get_expr(adbin,adrelid) end,
   'enum',(select jsonb_agg(enumlabel order by enumsortorder) from pg_enum where enumtypid=atttypid))) order by attnum)
   from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and adnum=attnum where a.attrelid=c.oid and attnum>0 and not attisdropped),
 'constraints',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',conname,'kind',contype,'def',case when contype='c' then pg_get_constraintdef(k.oid) end,
   'columns',(select jsonb_agg(attname order by o) from unnest(conkey) with ordinality u(n,o) join pg_attribute on attrelid=conrelid and attnum=n),
   'refTable',case when contype='f' then replace(confrelid::regclass::text,'auth.','auth_') end,
   'refColumns',(select jsonb_agg(attname order by o) from unnest(confkey) with ordinality u(n,o) join pg_attribute on attrelid=confrelid and attnum=n),
   'onDelete',case when contype='f' then confdeltype end)) order by contype desc,conname) from pg_constraint k where conrelid=c.oid and contype in('p','u','f','c')),'[]'),
 'indexes',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',i.relname,'unique',nullif(indisunique,false),'method',am.amname,'where',pg_get_expr(indpred,indrelid),
   'keys',(select jsonb_agg(pg_get_indexdef(indexrelid,n,true) order by n) from generate_series(1,indnkeyatts) n))) order by i.relname)
   from pg_index x join pg_class i on i.oid=indexrelid join pg_am am on am.oid=i.relam where indrelid=c.oid and not exists(select 1 from pg_constraint where conindid=indexrelid and contype in('p','u'))),'[]')
))) from pg_class c where relnamespace='public'::regnamespace and relkind='r';
