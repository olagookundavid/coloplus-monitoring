-- +goose Up
-- The two site identifiers are renamed to match how the business actually
-- refers to them: the code a tenant (the telecom operator occupying a site)
-- uses for it is tenant_id, and Coloplus's own code for the site is
-- site_code (shown to people as "Site ID"; not site_id, which already means
-- the site's internal UUID everywhere else in the schema).
ALTER TABLE sites RENAME COLUMN customer_site_code TO tenant_id;
ALTER TABLE sites RENAME COLUMN coloplus_code TO site_code;
ALTER INDEX sites_customer_site_code_key RENAME TO sites_tenant_id_key;
ALTER INDEX sites_coloplus_code_key RENAME TO sites_site_code_key;

ALTER TABLE calculation_run_rows RENAME COLUMN customer_site_code TO tenant_id;

-- +goose Down
ALTER TABLE sites RENAME COLUMN tenant_id TO customer_site_code;
ALTER TABLE sites RENAME COLUMN site_code TO coloplus_code;
ALTER INDEX sites_tenant_id_key RENAME TO sites_customer_site_code_key;
ALTER INDEX sites_site_code_key RENAME TO sites_coloplus_code_key;

ALTER TABLE calculation_run_rows RENAME COLUMN tenant_id TO customer_site_code;
