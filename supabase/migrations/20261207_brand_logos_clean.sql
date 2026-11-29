-- Brand logos → clean transparent white marks (applied 2026-11-29).
-- Originals stay in the media branch; to roll back, point url at the original file.
update brand_logos set url = '/api/media/1795974536874-lgw_versace_white.png' where url like '/api/media/1781186859050-09iflqy2j_asset_2versace.%';
update brand_logos set url = '/api/media/1795974536874-lgw_bhakty_white.png' where url like '/api/media/1781186963223-8pgzos0vt_asset_4new_logos_bhakty.%';
update brand_logos set url = '/api/media/1795974536874-lgw_fastrack_white.png' where url like '/api/media/1781186824849-qpn8s0w8r_asset_1fastrack.%';
update brand_logos set url = '/api/media/1795974536874-lgw_lenskart_white.png' where url like '/api/media/1781186359057-du9ovrsxp_lenskart_logo_freelogovectors.net_.%';
update brand_logos set url = '/api/media/1795974536874-lgw_kimirica_white.png' where url like '/api/media/1781186356481-4wbj56eha_images.%';
update brand_logos set url = '/api/media/1795974536874-lgw_alcis_white.png' where url like '/api/media/1781186836959-qmp92drkl_asset_3alcis.%';
update brand_logos set url = '/api/media/1795974536874-lgw_composecure_white.png' where url like '/api/media/1795688782750-zq3yqzns0_composecure.%';
update brand_logos set url = '/api/media/1795974536874-lgw_janasya_white.png' where url like '/api/media/1781186692478-xbks2x1tp_logo_animation_teal_9e02d644_0ec9_4060_9b89_856d0ac9a134.%';
update brand_logos set url = '/api/media/1795974536874-lgw_uppercase_white.png' where url like '/api/media/1781186876895-c97txun1n_asset_1uppercase.%';
update brand_logos set url = '/api/media/1795974536874-lgw_mcaffeine_white.png' where url like '/api/media/1781186364903-in3ilubf9_mcaffeine_logo_1.%';
update brand_logos set url = '/api/media/1795974536874-lgw_dennison_white.png' where url like '/api/media/1781186893112-8nrcrfj3l_asset_1densson.%';
update brand_logos set url = '/api/media/1795974536874-lgw_kleio_white.png' where url like '/api/media/1781186814161-4cxry5bks_asset_2klio.%';
update brand_logos set url = '/api/media/1795974536874-lgw_gnc_white.png' where url like '/api/media/1781186345682-b8o3dhwgb_gnc_logo.%';
update brand_logos set url = '/api/media/1795974536874-lgw_casio_white.png' where url like '/api/media/1781186717319-r718mszp9_casio_logo.svg.%';
update brand_logos set name = 'Kleio' where name = 'Klio';
update brand_logos set name = 'Dennison' where name = 'Densson';
