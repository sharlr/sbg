-- Notes become a controllable module in Roles & Permissions. Grant to every existing role so nobody loses access.
INSERT INTO permissions (id, code)
SELECT gen_random_uuid(), v.c FROM (VALUES ('notes.read'), ('notes.write')) AS v(c)
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE p.code IN ('notes.read', 'notes.write')
ON CONFLICT (role_id, permission_id) DO NOTHING;
