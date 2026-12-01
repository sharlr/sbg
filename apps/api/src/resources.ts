// One definition per master-data resource drives: API validation, permission checks, field-level
// restriction, and the generic list/form UI (served via /meta).
import { z } from 'zod';

export type FieldType = 'text' | 'textarea' | 'email' | 'int' | 'decimal' | 'date' | 'bool' | 'select' | 'ref' | 'currency' | 'user';

export interface Field {
  name: string;
  type: FieldType;
  label: [en: string, fr: string];
  required?: boolean;
  options?: string[];
  ref?: string;          // resource name for 'ref'
  list?: boolean;        // show as a list column
  restricted?: string;   // permission required to read/write this field
}

export interface Resource {
  name: string;
  model: string;                 // Prisma delegate
  title: [en: string, fr: string];
  read: string[] | null;         // any of these permissions; null = any tenant member
  write: string[];
  fields: Field[];
  display: string;               // field used as the label in reference pickers
  search: string[];
  number?: { field: string; series: string }; // auto-numbered field
  label?: (row: any) => string;             // picker label (defaults to row[display])
  baseWhere?: object;                       // fixed filter (e.g. only bank/cash accounts)
  createDefaults?: Record<string, unknown>; // values set on create, not editable
  validate?: (tx: any, data: Record<string, any>, rowId?: string) => Promise<void>; // cross-field / DB checks
}

const f = (name: string, type: FieldType, en: string, fr: string, extra: Partial<Field> = {}): Field =>
  ({ name, type, label: [en, fr], ...extra });

const STATUS = ['ACTIVE', 'INACTIVE'];
export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD MMM YYYY', 'MMM DD, YYYY'];
export const validTimezone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
export const EMPLOYMENT_TYPES = ['PERMANENT', 'TEMPORARY', 'INTERN_PAID', 'INTERN_UNPAID', 'FREELANCER'];
/** Types never paid through monthly payroll. */
export const UNSALARIED = ['INTERN_UNPAID', 'FREELANCER'];
const CHANGE_TYPES = ['ADDED', 'UPGRADED', 'REPLACED', 'CONFIGURATION', 'REPAIRED', 'REMOVED', 'OTHER'];
const KB_CATEGORIES = ['NETWORK', 'FIREWALL', 'SERVER', 'WINDOWS', 'LINUX', 'EMAIL', 'BACKUP', 'PRINTER', 'CCTV', 'TELEPHONY', 'SOFTWARE', 'SECURITY', 'OTHER'];

export const RESOURCES: Resource[] = [
  {
    name: 'currencies', model: 'currency', title: ['Currencies', 'Devises'], read: null, write: ['settings.manage'],
    display: 'code', search: ['code', 'name'],
    fields: [
      f('code', 'currency', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('decimals', 'int', 'Decimals', 'Décimales', { list: true }),
      f('isActive', 'bool', 'Active', 'Active', { list: true }),
    ],
  },
  {
    name: 'exchange-rates', model: 'exchangeRate', title: ['Exchange rates', 'Taux de change'], read: null, write: ['accounting.write'],
    display: 'currencyCode', search: ['currencyCode'],
    fields: [
      f('currencyCode', 'currency', 'Currency', 'Devise', { required: true, list: true }),
      f('rateDate', 'date', 'Date', 'Date', { required: true, list: true }),
      f('rate', 'decimal', 'Rate (to base)', 'Taux (vers base)', { required: true, list: true }),
    ],
  },
  {
    name: 'branches', model: 'branch', title: ['Branches', 'Agences'], read: null, write: ['settings.manage'],
    display: 'name', search: ['code', 'name'],
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('legalEntityId', 'ref', 'Company', 'Société', { ref: 'legal-entities', required: true, list: true }),
      f('address', 'text', 'Address', 'Adresse', { list: true }),
      f('dateFormat', 'select', 'Date format (blank = company)', 'Format de date (vide = société)', { options: DATE_FORMATS }),
      f('timeFormat', 'select', 'Time format (blank = company)', 'Format d’heure (vide = société)', { options: ['24h', '12h'] }),
      f('timezone', 'text', 'Timezone (blank = company), e.g. Asia/Kolkata', 'Fuseau (vide = société), ex. Asia/Kolkata'),
      f('isActive', 'bool', 'Active', 'Active', { list: true }),
    ],
    validate: async (_tx, d) => {
      if (d.timezone && !validTimezone(d.timezone)) throw new ResourceError('INVALID_TIMEZONE', 'Unknown timezone (use a name like Asia/Kolkata or Asia/Dubai)');
    },
  },
  {
    name: 'warehouses', model: 'warehouse', title: ['Warehouses', 'Entrepôts'], read: null, write: ['inventory.write'],
    display: 'name', search: ['code', 'name'],
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('branchId', 'ref', 'Branch', 'Agence', { ref: 'branches', list: true }),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'tax-categories', model: 'taxCategory', title: ['Tax categories', 'Catégories de taxe'], read: null, write: ['accounting.write'],
    display: 'name', search: ['name'],
    fields: [
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('rate', 'decimal', 'Rate %', 'Taux %', { required: true, list: true }),
      f('isActive', 'bool', 'Active', 'Active', { list: true }),
    ],
  },
  {
    name: 'departments', model: 'department', title: ['Departments', 'Départements'], read: ['employees.read'], write: ['employees.write'],
    display: 'name', search: ['name'], fields: [f('name', 'text', 'Name', 'Nom', { required: true, list: true })],
  },
  {
    name: 'designations', model: 'designation', title: ['Job positions', 'Postes'], read: ['employees.read'], write: ['employees.write'],
    display: 'name', search: ['name'], fields: [f('name', 'text', 'Name', 'Nom', { required: true, list: true })],
  },
  {
    name: 'employees', model: 'employee', title: ['Employees', 'Employés'],
    read: ['employees.read', 'workorders.write', 'visits.manage', 'payroll.read'], write: ['employees.write'],
    display: 'lastName', search: ['code', 'firstName', 'lastName', 'email'], label: (r) => `${r.code} · ${r.firstName} ${r.lastName}`,
    fields: [
      f('code', 'text', 'Employee code', 'Matricule', { required: true, list: true }),
      f('firstName', 'text', 'First name', 'Prénom', { required: true, list: true }),
      f('lastName', 'text', 'Last name', 'Nom', { required: true, list: true }),
      f('departmentId', 'ref', 'Department', 'Département', { ref: 'departments', list: true }),
      f('designationId', 'ref', 'Position', 'Poste', { ref: 'designations', list: true }),
      f('branchId', 'ref', 'Branch', 'Agence', { ref: 'branches' }),
      f('phone', 'text', 'Phone', 'Téléphone', { list: true }),
      f('email', 'email', 'Email', 'Email'),
      f('homeAddress', 'text', 'Residence address', 'Adresse du domicile'),
      f('latitude', 'decimal', 'Residence latitude', 'Latitude du domicile'),
      f('longitude', 'decimal', 'Residence longitude', 'Longitude du domicile'),
      f('gpsIntervalSeconds', 'int', 'GPS capture interval (seconds)', 'Intervalle de capture GPS (secondes)'),
      f('employmentType', 'select', 'Employment type', 'Type de contrat', { options: EMPLOYMENT_TYPES, list: true }), // defaults to PERMANENT
      f('hireDate', 'date', 'Hire date', "Date d'embauche"),
      f('contractEnd', 'date', 'Contract / internship end', 'Fin de contrat / stage'),
      f('status', 'select', 'Status', 'Statut', { options: STATUS, list: true }),
      f('userId', 'user', 'Login account', 'Compte de connexion'),
      f('hourlyCost', 'decimal', 'Hourly cost', 'Coût horaire', { restricted: 'salaries.read' }),
      f('monthlySalary', 'decimal', 'Base salary', 'Salaire de base', { restricted: 'salaries.read' }),
      f('declaration', 'select', 'Declaration', 'Déclaration', { options: ['DECLARED', 'UNDECLARED', 'FIXED'], restricted: 'salaries.read' }),
      f('seniorityAmount', 'decimal', 'Seniority allowance (monthly)', 'Prime d’ancienneté (mensuelle)', { restricted: 'salaries.read' }),
      f('cnssAmount', 'decimal', 'CNSS (monthly, employee share)', 'CNSS (mensuelle, part salariale)', { restricted: 'salaries.read' }),
    ],
    validate: async (tx, d, rowId) => {
      const cur = rowId ? await tx.employee.findUnique({ where: { id: rowId } }) : null;
      const type = d.employmentType ?? cur?.employmentType ?? 'PERMANENT';
      const salary = d.monthlySalary === undefined ? cur?.monthlySalary : d.monthlySalary;
      if (type === 'INTERN_UNPAID' && salary != null && Number(salary) > 0) throw new ResourceError('UNPAID_INTERN_SALARY', 'An unpaid intern has no base salary: clear it or choose “paid intern”');
      const hire = d.hireDate === undefined ? cur?.hireDate : d.hireDate;
      const end = d.contractEnd === undefined ? cur?.contractEnd : d.contractEnd;
      if (hire && end && new Date(end) < new Date(hire)) throw new ResourceError('INVALID_DATES', 'The contract ends before the hire date');
      if (d.gpsIntervalSeconds != null && (Number(d.gpsIntervalSeconds) < 10 || Number(d.gpsIntervalSeconds) > 3600)) throw new ResourceError('INVALID_GPS_INTERVAL', 'GPS capture interval must be between 10 and 3600 seconds');
    },
  },
  {
    name: 'leave-types', model: 'leaveType', title: ['Leave types', 'Types de congé'], read: null, write: ['leave.approve', 'settings.manage'],
    display: 'name', search: ['code', 'name'], label: (r) => r.name,
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('annualDays', 'decimal', 'Days per year', 'Jours par an', { list: true }),
      f('tracksBalance', 'bool', 'Counted against a yearly balance', 'Décompté d’un solde annuel', { list: true }),
      f('paid', 'bool', 'Paid', 'Payé', { list: true }),
      f('maxCarryOver', 'decimal', 'Max. days carried to next year (empty = all)', 'Report max. sur l’année suivante (vide = tout)'),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'its-brackets', model: 'itsBracket', title: ['ITS brackets', 'Barème ITS'], read: ['payroll.read'], write: ['payroll.write'],
    display: 'lowerBound', search: [], label: (r) => `${r.lowerBound} – ${r.upperBound}`,
    fields: [
      f('lowerBound', 'decimal', 'Lower bound', 'Borne inférieure', { required: true, list: true }),
      f('upperBound', 'decimal', 'Upper bound', 'Borne supérieure', { required: true, list: true }),
      f('taxAmount', 'decimal', 'Tax amount', 'Montant de l’impôt', { required: true, list: true }),
    ],
    validate: async (tx, data, rowId) => {
      const cur = rowId ? await tx.itsBracket.findUnique({ where: { id: rowId } }) : null; // updates may send only the changed fields
      const lo = String(data.lowerBound ?? cur?.lowerBound); const hi = String(data.upperBound ?? cur?.upperBound);
      if (Number(hi) < Number(lo)) throw new ResourceError('INVALID_BRACKET', 'The upper bound must be at least the lower bound');
      const overlap = await tx.itsBracket.findFirst({
        where: { deletedAt: null, ...(rowId && { id: { not: rowId } }), lowerBound: { lte: hi }, upperBound: { gte: lo } },
      });
      if (overlap) throw new ResourceError('BRACKET_OVERLAP', `Overlaps the bracket ${overlap.lowerBound} – ${overlap.upperBound}`);
    },
  },
  {
    name: 'public-holidays', model: 'publicHoliday', title: ['Public holidays', 'Jours fériés'], read: null, write: ['leave.approve', 'settings.manage'],
    display: 'name', search: ['name'],
    fields: [
      f('holidayDate', 'date', 'Date', 'Date', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
    ],
  },
  {
    name: 'recurring-entries', model: 'recurringEntry', title: ['Recurring expenses & income', 'Dépenses & revenus récurrents'],
    read: ['expenses.read', 'expenses.write', 'payments.read', 'payments.write'], write: ['expenses.write', 'payments.write'],
    display: 'name', search: ['name', 'description'],
    validate: validateRecurring,
    fields: [
      f('kind', 'select', 'Type', 'Type', { options: ['EXPENSE', 'INCOME'], required: true, list: true }),
      f('name', 'text', 'Name (e.g. Office rent)', 'Nom (ex. Loyer du bureau)', { required: true, list: true }),
      f('supplierId', 'ref', 'Supplier (expense)', 'Fournisseur (dépense)', { ref: 'suppliers', list: true }),
      f('clientId', 'ref', 'Client / tenant (income)', 'Client / locataire (revenu)', { ref: 'clients' }),
      f('accountId', 'ref', 'Expense or income account', 'Compte de charge ou de produit', { ref: 'accounts', required: true }),
      f('payAccountId', 'ref', 'Paid from / received into', 'Payé depuis / encaissé sur', { ref: 'payment-accounts' }),
      f('amount', 'decimal', 'Amount (empty if it varies, e.g. electricity)', 'Montant (vide s’il varie, ex. électricité)', { list: true }),
      f('currencyCode', 'currency', 'Currency', 'Devise', { required: true }),
      f('frequency', 'select', 'Frequency', 'Fréquence', { options: ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'WEEKLY'], required: true, list: true }),
      f('startDate', 'date', 'First due date', 'Première échéance', { required: true, list: true }),
      f('endDate', 'date', 'Last due date (optional)', 'Dernière échéance (facultatif)'),
      f('remindDays', 'int', 'Remind me (days before)', 'Me rappeler (jours avant)'),
      f('description', 'textarea', 'Notes', 'Notes'),
      f('status', 'select', 'Status', 'Statut', { options: ['ACTIVE', 'PAUSED'], list: true }),
    ],
  },  {
    name: 'clients', model: 'client', title: ['Clients', 'Clients'], read: ['clients.read'], write: ['clients.write'],
    display: 'legalName', search: ['clientCode', 'legalName', 'displayName', 'email', 'phone'],
    fields: [
      f('clientCode', 'text', 'Client code', 'Code client', { list: true }),
      f('legalName', 'text', 'Company name', 'Raison sociale', { required: true, list: true }),
      f('displayName', 'text', 'Display name', "Nom d'usage"),
      f('contactPerson', 'text', 'Contact person', 'Contact', { list: true }),
      f('phone', 'text', 'Phone', 'Téléphone', { list: true }),
      f('email', 'email', 'Email', 'Email', { list: true }),
      f('address', 'textarea', 'Address (one line per row)', 'Adresse (une ligne par rangée)'),
      f('city', 'text', 'City', 'Ville', { list: true }),
      f('country', 'text', 'Country', 'Pays'),
      f('paymentTermsDays', 'int', 'Payment terms (days)', 'Délai de paiement (jours)'),
      f('currencyCode', 'currency', 'Currency', 'Devise'),
      f('creditLimit', 'decimal', 'Credit limit', 'Plafond de crédit'),
      f('status', 'select', 'Status', 'Statut', { options: STATUS, list: true }),
    ],
  },
  {
    name: 'client-locations', model: 'clientLocation', title: ['Client locations', 'Sites clients'], read: ['clients.read'], write: ['clients.write'],
    display: 'label', search: ['label', 'address'],
    fields: [
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('label', 'text', 'Site name', 'Nom du site', { required: true, list: true }),
      f('address', 'text', 'Address', 'Adresse', { list: true }),
      f('latitude', 'decimal', 'Latitude', 'Latitude', { required: true, list: true }),
      f('longitude', 'decimal', 'Longitude', 'Longitude', { required: true, list: true }),
      f('radiusMeters', 'int', 'Geofence radius (m)', 'Rayon (m)', { list: true }),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'client-contacts', model: 'clientContact', title: ['Client contacts', 'Contacts clients'], read: ['clients.read'], write: ['clients.write'],
    display: 'name', search: ['name', 'email', 'phone'],
    fields: [
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('role', 'text', 'Role', 'Fonction', { list: true }),
      f('phone', 'text', 'Phone', 'Téléphone', { list: true }),
      f('email', 'email', 'Email', 'Email', { list: true }),
    ],
  },
  {
    name: 'client-assets', model: 'clientAsset', title: ['Client inventory', 'Inventaire client'], read: ['clientit.read'], write: ['clientit.write'],
    display: 'name', search: ['name', 'brand', 'model', 'serialNumber', 'ipAddress', 'hostname'],
    label: (r) => [r.name, r.ipAddress, r.serialNumber].filter(Boolean).join(' · '),
    fields: [
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('clientLocationId', 'ref', 'Site', 'Site', { ref: 'client-locations' }),
      f('categoryId', 'ref', 'Category', 'Catégorie', { ref: 'asset-categories', required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('brand', 'text', 'Brand', 'Marque', { list: true }),
      f('model', 'text', 'Model', 'Modèle', { list: true }),
      f('serialNumber', 'text', 'Serial number', 'N° de série', { list: true }),
      f('ipAddress', 'text', 'IP address', 'Adresse IP', { list: true }),
      f('hostname', 'text', 'Hostname', 'Nom d’hôte'),
      f('osVersion', 'text', 'OS / firmware', 'OS / firmware'),
      f('installedAt', 'date', 'Installed on', 'Installé le'),
      f('warrantyEnd', 'date', 'Warranty until', 'Garantie jusqu’au', { list: true }),
      f('status', 'select', 'Status', 'Statut', { options: ['ACTIVE', 'FAULTY', 'RETIRED'], required: true, list: true }),
      f('notes', 'textarea', 'Notes', 'Notes'),
    ],
    validate: async (tx, d, rowId) => {
      const cur = rowId ? await tx.clientAsset.findUnique({ where: { id: rowId } }) : null;
      const clientId = d.clientId ?? cur?.clientId;
      const loc = d.clientLocationId === undefined ? cur?.clientLocationId : d.clientLocationId;
      if (loc && !(await tx.clientLocation.count({ where: { id: loc, clientId } }))) throw new ResourceError('INVALID_SITE', 'The site belongs to another client');
      if (d.categoryId && d.categoryId !== cur?.categoryId && !(await tx.assetCategory.count({ where: { id: d.categoryId, deletedAt: null, isActive: true } }))) throw new ResourceError('INVALID_CATEGORY', 'Choose an active category');
    },
  },
  {
    name: 'asset-categories', model: 'assetCategory', title: ['Inventory categories', 'Catégories d’inventaire'], read: ['clientit.read'], write: ['clientit.write'],
    display: 'name', search: ['name'], label: (r) => (r.isActive ? r.name : `${r.name} (inactive)`),
    fields: [
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
    validate: async (tx, d, rowId) => {
      if (d.name && (await tx.assetCategory.count({ where: { name: { equals: d.name, mode: 'insensitive' }, deletedAt: null, ...(rowId && { id: { not: rowId } }) } }))) {
        throw new ResourceError('DUPLICATE_NAME', 'A category with this name already exists');
      }
    },
  },
  {
    name: 'client-changes', model: 'clientChange', title: ['Client change log', 'Historique des changements'], read: ['clientit.read'], write: ['clientit.write'],
    display: 'description', search: ['description', 'requestedBy'],
    fields: [
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('changeDate', 'date', 'Date of change', 'Date du changement', { required: true, list: true }),
      f('changeType', 'select', 'Type', 'Type', { options: CHANGE_TYPES, required: true, list: true }),
      f('assetId', 'ref', 'Equipment', 'Équipement', { ref: 'client-assets', list: true }),
      f('description', 'textarea', 'What changed', 'Ce qui a changé', { required: true, list: true }),
      f('requestedBy', 'text', 'Requested by', 'Demandé par', { list: true }),
      f('requestedAt', 'date', 'Requested on', 'Demandé le', { list: true }),
      f('performedById', 'ref', 'Done by', 'Réalisé par', { ref: 'employees', list: true }),
      f('itemId', 'ref', 'Material added', 'Matériel ajouté', { ref: 'items' }),
      f('quantity', 'decimal', 'Quantity', 'Quantité'),
      f('workOrderId', 'ref', 'Work order', 'Ordre d’intervention', { ref: 'work-orders' }),
    ],
    validate: async (tx, d, rowId) => {
      const cur = rowId ? await tx.clientChange.findUnique({ where: { id: rowId } }) : null;
      const clientId = d.clientId ?? cur?.clientId;
      const asset = d.assetId === undefined ? cur?.assetId : d.assetId;
      if (asset && !(await tx.clientAsset.count({ where: { id: asset, clientId } }))) throw new ResourceError('INVALID_ASSET', 'The equipment belongs to another client');
      const wo = d.workOrderId === undefined ? cur?.workOrderId : d.workOrderId;
      if (wo && !(await tx.workOrder.count({ where: { id: wo, clientId } }))) throw new ResourceError('INVALID_WORK_ORDER', 'The work order belongs to another client');
    },
  },
  {
    name: 'kb-articles', model: 'kbArticle', title: ['Knowledge library', 'Bibliothèque technique'], read: null, write: ['knowledge.write'],
    display: 'title', search: ['title', 'problem', 'solution', 'commands', 'tags'],
    fields: [
      f('title', 'text', 'Title', 'Titre', { required: true, list: true }),
      f('category', 'select', 'Category', 'Catégorie', { options: KB_CATEGORIES, required: true, list: true }),
      f('tags', 'text', 'Tags (comma separated)', 'Mots-clés (séparés par des virgules)', { list: true }),
      f('problem', 'textarea', 'Problem / symptoms', 'Problème / symptômes'),
      f('solution', 'textarea', 'Solution / steps', 'Solution / étapes'),
      f('commands', 'textarea', 'Commands used', 'Commandes utilisées'),
      f('expertId', 'ref', 'Who to ask', 'Personne à contacter', { ref: 'employees', list: true }),
    ],
  },
  {
    name: 'contracts', model: 'clientContract', title: ['Support contracts', 'Contrats de support'], read: ['clients.read', 'sales.read'], write: ['sales.write'],
    display: 'title', search: ['title'],
    fields: [
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('title', 'text', 'Title', 'Intitulé', { required: true, list: true }),
      f('description', 'textarea', 'Description', 'Description'),
      f('amount', 'decimal', 'Amount per period', 'Montant par période', { required: true, list: true }),
      f('currencyCode', 'currency', 'Currency', 'Devise', { list: true }),
      f('billingFrequency', 'select', 'Billing', 'Facturation', { options: ['MONTHLY', 'QUARTERLY', 'YEARLY'], list: true }),
      f('discountType', 'select', 'Discount type', 'Type de remise', { options: ['PERCENT', 'AMOUNT'] }),
      f('discountValue', 'decimal', 'Discount (% or amount per period)', 'Remise (% ou montant par période)', { list: true }),
      f('startDate', 'date', 'Start', 'Début', { required: true, list: true }),
      f('endDate', 'date', 'End', 'Fin'),
      f('status', 'select', 'Status', 'Statut', { options: ['ACTIVE', 'ENDED'], list: true }),
    ],
  },
  {
    name: 'suppliers', model: 'supplier', title: ['Suppliers', 'Fournisseurs'], read: ['suppliers.read', 'purchasing.read', 'expenses.write'], write: ['suppliers.write'],
    display: 'name', search: ['code', 'name', 'email'],
    fields: [
      f('code', 'text', 'Code', 'Code', { list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('email', 'email', 'Email', 'Email', { list: true }),
      f('phone', 'text', 'Phone', 'Téléphone', { list: true }),
      f('address', 'textarea', 'Address (one line per row)', 'Adresse (une ligne par rangée)'),
      f('currencyCode', 'currency', 'Currency', 'Devise'),
      f('status', 'select', 'Status', 'Statut', { options: STATUS, list: true }),
    ],
  },
  {
    name: 'item-categories', model: 'itemCategory', title: ['Item categories', "Catégories d'articles"], read: null, write: ['inventory.write'],
    display: 'name', search: ['name'], fields: [f('name', 'text', 'Name', 'Nom', { required: true, list: true })],
  },
  {
    name: 'items', model: 'item', title: ['Items & services', 'Articles & services'], read: null, write: ['inventory.write'],
    display: 'name', search: ['code', 'name'], label: (r) => `${r.code} · ${r.name}`,
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Désignation', { required: true, list: true }),
      f('description', 'textarea', 'Description', 'Description'),
      f('categoryId', 'ref', 'Category', 'Catégorie', { ref: 'item-categories', list: true }),
      f('itemType', 'select', 'Type', 'Type', { options: ['STOCK', 'SERVICE', 'NON_STOCK'], list: true }),
      f('unit', 'text', 'Unit', 'Unité'),
      f('purchasePrice', 'decimal', 'Purchase price', "Prix d'achat", { restricted: 'inventory.read' }),
      f('sellingPrice', 'decimal', 'Selling price', 'Prix de vente', { list: true }),
      f('minimumStock', 'decimal', 'Minimum stock', 'Stock minimum'),
      f('warrantyMonths', 'int', 'Warranty (months)', 'Garantie (mois)'),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'accounts', model: 'account', title: ['Chart of accounts', 'Plan comptable'],
    read: ['accounting.read', 'banking.read', 'payments.write', 'expenses.write'], write: ['accounting.write'],
    display: 'code', search: ['code', 'name'], label: (r) => `${r.code} · ${r.name}`,
    validate: validateAccountTree,
    fields: [
      f('code', 'text', 'Code', 'Numéro', { required: true, list: true }),
      f('name', 'text', 'Name', 'Intitulé', { required: true, list: true }),
      f('accountType', 'select', 'Type', 'Type', { options: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'], required: true, list: true }),
      f('parentId', 'ref', 'Parent group', 'Groupe parent', { ref: 'accounts' }),
      f('isGroup', 'bool', 'Group (totals its children, no postings)', 'Groupe (totalise ses enfants, sans écritures)', { list: true }),
      f('isBank', 'bool', 'Bank account', 'Compte bancaire', { list: true }),
      f('isCash', 'bool', 'Cash account', 'Caisse', { list: true }),
      f('currencyCode', 'currency', 'Currency', 'Devise'),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'payment-accounts', model: 'account', title: ['Payment accounts', 'Comptes de paiement'],
    read: ['banking.read', 'payments.write', 'expenses.write', 'settings.manage'], write: ['accounting.write', 'settings.manage'],
    display: 'code', search: ['code', 'name'], label: (r) => `${r.code} · ${r.name}`,
    baseWhere: { OR: [{ isBank: true }, { isCash: true }] }, createDefaults: { accountType: 'ASSET' },
    validate: async (tx, data, rowId) => {
      const current = rowId ? await tx.account.findUnique({ where: { id: rowId } }) : null;
      const isBank = data.isBank ?? current?.isBank;
      const isCash = data.isCash ?? current?.isCash;
      if (!isBank && !isCash) throw new ResourceError('PAYMENT_ACCOUNT_TYPE', 'Tick "Bank account" or "Cash account"');
      await validateAccountTree(tx, data, rowId);
    },
    fields: [
      f('code', 'text', 'Account code', 'Numéro de compte', { required: true, list: true }),
      f('name', 'text', 'Name (e.g. BCI current account)', 'Nom (ex. BCI compte courant)', { required: true, list: true }),
      f('isBank', 'bool', 'Bank account', 'Compte bancaire', { list: true }),
      f('isCash', 'bool', 'Cash account', 'Caisse', { list: true }),
      f('currencyCode', 'currency', 'Currency', 'Devise', { list: true }),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'legal-entities', model: 'legalEntity', title: ['Legal entities', 'Entités juridiques'], read: null, write: ['settings.manage'],
    display: 'name', search: ['code', 'name'], label: (r) => `${r.code} · ${r.name}`,
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name', 'Nom', { required: true, list: true }),
      f('taxId', 'text', 'Tax ID (NIF)', 'NIF', { list: true }),
      f('address', 'textarea', 'Address', 'Adresse', { list: true }),
      f('status', 'select', 'Status', 'Statut', { options: STATUS, list: true }),
    ],
  },
  {
    name: 'payment-methods', model: 'paymentMethod', title: ['Receipt channels', 'Canaux d’encaissement'], read: null, write: ['settings.manage'],
    display: 'name', search: ['code', 'name'], label: (r) => r.name,
    fields: [
      f('code', 'text', 'Code', 'Code', { required: true, list: true }),
      f('name', 'text', 'Name (e.g. Cash, Cheque, Waafi)', 'Nom (ex. Espèces, Chèque, Waafi)', { required: true, list: true }),
      f('accountId', 'ref', 'Default bank / cash account', 'Compte banque / caisse par défaut', { ref: 'payment-accounts', list: true }),
      f('isActive', 'bool', 'Active', 'Actif', { list: true }),
    ],
  },
  {
    name: 'work-orders', model: 'workOrder', title: ['Work orders', "Ordres d'intervention"],
    read: ['workorders.read', 'visits.manage'], write: ['workorders.write'],
    display: 'title', search: ['number', 'title'], number: { field: 'number', series: 'WO' },
    label: (r) => `${r.number} · ${r.title}`,
    fields: [
      f('number', 'text', 'Number', 'Numéro', { list: true }),
      f('clientId', 'ref', 'Client', 'Client', { ref: 'clients', required: true, list: true }),
      f('clientLocationId', 'ref', 'Site', 'Site', { ref: 'client-locations' }),
      f('title', 'text', 'Title', 'Intitulé', { required: true, list: true }),
      f('description', 'textarea', 'Work requested', 'Travaux demandés'),
      f('workType', 'select', 'Type', 'Type', { options: ['SUPPORT', 'INSTALLATION', 'REPAIR', 'MAINTENANCE', 'OTHER'], list: true }),
      f('priority', 'select', 'Priority', 'Priorité', { options: ['LOW', 'NORMAL', 'HIGH', 'URGENT'], list: true }),
      f('status', 'select', 'Status', 'Statut', { options: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'], list: true }),
      f('scheduledDate', 'date', 'Scheduled', 'Planifié', { list: true }),
    ],
  },
];

export const resourceByName = new Map(RESOURCES.map((r) => [r.name, r]));

function fieldSchema(fd: Field): z.ZodTypeAny {
  switch (fd.type) {
    case 'text': return z.string().trim().min(fd.required ? 1 : 0).max(300);
    case 'textarea': return z.string().trim().max(20000);
    case 'email': return z.string().trim().email().max(320);
    case 'int': return z.coerce.number().int().min(-1_000_000_000).max(1_000_000_000);
    case 'decimal': return z.union([z.string(), z.number()]).transform(String).refine((v) => /^-?\d{1,14}(\.\d{1,8})?$/.test(v), 'Invalid number');
    case 'date': return z.coerce.date();
    case 'bool': return z.boolean();
    case 'select': return z.enum(fd.options as [string, ...string[]]);
    case 'ref': case 'user': return z.string().uuid();
    case 'currency': return z.string().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code');
  }
}

/** Builds the create (required enforced) or update (all optional, nullable) schema for a resource. */
export function writeSchema(r: Resource, mode: 'create' | 'update') {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const fd of r.fields) {
    if (r.number?.field === fd.name) continue; // server-assigned
    const s = fieldSchema(fd);
    shape[fd.name] = mode === 'create' && fd.required ? s : s.nullable().optional();
  }
  return z.object(shape).strict();
}

/** Validation failure raised by resource hooks (mapped to HTTP 400). */
/** Recurring entry: expense ⇄ expense account + supplier, income ⇄ income account + client; money account must be bank/cash. */
export async function validateRecurring(tx: any, data: Record<string, any>, rowId?: string) {
  const cur = rowId ? await tx.recurringEntry.findUnique({ where: { id: rowId } }) : null;
  const v = (k: string) => (data[k] !== undefined ? data[k] : cur?.[k]);
  const kind = v('kind');
  const acc = await tx.account.findFirst({ where: { id: v('accountId'), deletedAt: null } });
  if (!acc || acc.accountType !== kind) throw new ResourceError('INVALID_ACCOUNT', kind === 'EXPENSE' ? 'Choose an expense account' : 'Choose an income account');
  if (acc.isGroup) throw new ResourceError('INVALID_ACCOUNT', 'Choose a sub-account, not a group account');
  if (kind === 'EXPENSE' && v('clientId')) throw new ResourceError('INVALID_PARTY', 'An expense is linked to a supplier, not a client');
  if (kind === 'INCOME' && v('supplierId')) throw new ResourceError('INVALID_PARTY', 'An income is linked to a client, not a supplier');
  const pay = v('payAccountId');
  if (pay && !(await tx.account.findFirst({ where: { id: pay, deletedAt: null, OR: [{ isBank: true }, { isCash: true }] } }))) {
    throw new ResourceError('INVALID_ACCOUNT', 'Choose a bank or cash account');
  }
  const start = v('startDate'); const end = v('endDate');
  if (start && end && new Date(end) < new Date(start)) throw new ResourceError('INVALID_DATES', 'The last due date is before the first one');
  const rd = v('remindDays');
  if (rd !== undefined && rd !== null && (rd < 0 || rd > 60)) throw new ResourceError('INVALID_REMINDER', 'Reminder: 0 to 60 days before');
}

export class ResourceError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/**
 * Chart-of-accounts tree rules: a parent must be an active group of the same type, never the account itself
 * or one of its descendants; an account with postings cannot become a group; a group with children stays a group.
 */
export async function validateAccountTree(tx: any, data: Record<string, any>, rowId?: string) {
  const current = rowId ? await tx.account.findUnique({ where: { id: rowId } }) : null;
  const parentId = data.parentId !== undefined ? data.parentId : current?.parentId;
  const accountType = data.accountType ?? current?.accountType ?? 'ASSET';
  const isGroup = data.isGroup ?? current?.isGroup ?? false;
  if (parentId) {
    if (parentId === rowId) throw new ResourceError('INVALID_PARENT', 'An account cannot be its own parent');
    const parent = await tx.account.findFirst({ where: { id: parentId, deletedAt: null } });
    if (!parent) throw new ResourceError('INVALID_PARENT', 'Unknown parent account');
    if (!parent.isGroup) throw new ResourceError('INVALID_PARENT', 'The parent must be a group account');
    if (parent.accountType !== accountType) throw new ResourceError('INVALID_PARENT', 'The parent must have the same account type');
    // Walk up from the parent: reaching this account would create a cycle.
    let cursor = parent;
    for (let depth = 0; cursor?.parentId && depth < 50; depth++) {
      if (cursor.parentId === rowId) throw new ResourceError('INVALID_PARENT', 'An account cannot be moved under its own child');
      cursor = await tx.account.findUnique({ where: { id: cursor.parentId } });
    }
  }
  if (rowId && isGroup && !current?.isGroup && (await tx.journalLine.count({ where: { accountId: rowId } })) > 0) {
    throw new ResourceError('HAS_POSTINGS', 'This account already has postings, so it cannot become a group');
  }
  if (rowId && !isGroup && current?.isGroup && (await tx.account.count({ where: { parentId: rowId, deletedAt: null } })) > 0) {
    throw new ResourceError('HAS_CHILDREN', 'Move or remove the child accounts before un-grouping this account');
  }
  if (isGroup && (data.isBank || data.isCash)) throw new ResourceError('GROUP_PAYMENT', 'A group cannot be a bank or cash account');
}