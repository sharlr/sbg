// Permission catalogue and seeded system roles (spec §7.4, §7.5). Enforced in the API, not just the menu.
export const PERMISSIONS = [
  'settings.manage', 'users.manage', 'roles.manage', 'audit.read', 'backups.manage',
  'clients.read', 'clients.write', 'suppliers.read', 'suppliers.write',
  'employees.read', 'employees.write', 'salaries.read',
  'attendance.self', 'attendance.manage',
  'workorders.read', 'workorders.write', 'visits.self', 'visits.manage',
  'inventory.read', 'inventory.write', 'purchasing.read', 'purchasing.write',
  'sales.read', 'sales.write', 'invoices.approve',
  'payments.read', 'payments.write', 'banking.read',
  'expenses.read', 'expenses.write', 'expenses.approve',
  'accounting.read', 'accounting.write',
  'reports.operational', 'reports.financial',
  'payroll.read', 'payroll.write',
  'tasks.manage', 'leave.approve',
  'clientit.read', 'clientit.write', 'credentials.read', 'credentials.write', 'knowledge.write',
  'notes.read', 'notes.write',
] as const;

const except = (...drop: string[]) => PERMISSIONS.filter((p) => !drop.includes(p));

export const SYSTEM_ROLES: Record<string, { name: string; perms: readonly string[] }> = {
  TENANT_OWNER: { name: 'Tenant Owner / Super Admin', perms: PERMISSIONS },
  GENERAL_MANAGER: { name: 'General Manager', perms: except('roles.manage', 'settings.manage', 'backups.manage') },
  FINANCE_MANAGER: {
    name: 'Finance Manager',
    perms: ['attendance.self', 'clients.read', 'suppliers.read', 'inventory.read', 'purchasing.read', 'sales.read', 'sales.write',
      'invoices.approve', 'payments.read', 'payments.write', 'banking.read', 'expenses.read', 'expenses.write', 'expenses.approve',
      'accounting.read', 'accounting.write', 'reports.operational', 'reports.financial', 'payroll.read', 'payroll.write', 'salaries.read',
      'employees.read', 'tasks.manage'],
  },
  ACCOUNTANT: {
    name: 'Accountant',
    perms: ['attendance.self', 'clients.read', 'suppliers.read', 'purchasing.read', 'sales.read', 'payments.read', 'payments.write',
      'banking.read', 'expenses.read', 'expenses.write', 'accounting.read', 'accounting.write', 'reports.financial'],
  },
  TECHNICAL_MANAGER: {
    name: 'Technical Manager',
    perms: ['attendance.self', 'attendance.manage', 'clients.read', 'employees.read', 'workorders.read', 'workorders.write',
      'visits.self', 'visits.manage', 'inventory.read', 'reports.operational', 'tasks.manage', 'leave.approve',
      'clientit.read', 'clientit.write', 'credentials.read', 'credentials.write', 'knowledge.write'],
  },
  SERVICE_COORDINATOR: {
    name: 'Service Coordinator',
    perms: ['attendance.self', 'clients.read', 'employees.read', 'workorders.read', 'workorders.write', 'visits.manage', 'tasks.manage',
      'clientit.read', 'clientit.write', 'knowledge.write'],
  },
  TECHNICIAN: { name: 'Technician', perms: ['attendance.self', 'visits.self', 'knowledge.write'] },
  SALES_MANAGER: {
    name: 'Sales Manager',
    perms: ['attendance.self', 'clients.read', 'clients.write', 'inventory.read', 'sales.read', 'sales.write', 'reports.operational', 'tasks.manage'],
  },
  SALES_EMPLOYEE: { name: 'Sales Employee', perms: ['attendance.self', 'clients.read', 'inventory.read', 'sales.read', 'sales.write'] },
  STORE_MANAGER: {
    name: 'Store Manager',
    perms: ['attendance.self', 'clients.read', 'suppliers.read', 'suppliers.write', 'inventory.read', 'inventory.write',
      'purchasing.read', 'purchasing.write'],
  },
  STOREKEEPER: {
    name: 'Storekeeper',
    perms: ['attendance.self', 'clients.read', 'inventory.read', 'inventory.write', 'purchasing.read'],
  },
  HR_MANAGER: {
    name: 'HR Manager',
    perms: ['attendance.self', 'attendance.manage', 'employees.read', 'employees.write', 'salaries.read', 'payroll.read', 'reports.operational', 'tasks.manage', 'leave.approve'],
  },
};
