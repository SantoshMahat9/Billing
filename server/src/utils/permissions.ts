export const ROLES = ['owner', 'manager', 'billing_staff'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'products:view',
  'products:manage',
  'prices:edit',
  'sales:create',
  'sales:reprint',
  'discount:apply',
  'udhar:give',
  'customers:view',
  'customers:manage',
  'payments:collect',
  'stock:adjust',
  'purchases:create',
  'returns:create',
  'reports:view',
  'users:manage',
  'settings:manage',
  'audit:view',
  'backup:download',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// Starting defaults (least privilege). The owner still has to confirm these.
const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  manager: [
    'products:view',
    'products:manage',
    'sales:create',
    'sales:reprint',
    'discount:apply',
    'udhar:give',
    'customers:view',
    'customers:manage',
    'payments:collect',
    'stock:adjust',
    'purchases:create',
    'returns:create',
    'reports:view',
  ],
  // Staff can add customers, but not take Udhar payments or set a customer's old
  // balance or limit. The owner's settings add to this list below.
  billing_staff: ['products:view', 'sales:create', 'customers:view', 'customers:manage'],
};

export function permissionsFor(
  role: Role,
  policy: { billingStaffCanDiscount: boolean; billingStaffCanGiveUdhar: boolean; billingStaffCanReturn: boolean },
): Permission[] {
  const permissions = [...ROLE_PERMISSIONS[role]];
  if (role === 'billing_staff') {
    if (policy.billingStaffCanDiscount) permissions.push('discount:apply');
    if (policy.billingStaffCanGiveUdhar) permissions.push('udhar:give');
    // A return starts from the old bill, so staff must be able to look bills up.
    if (policy.billingStaffCanReturn) permissions.push('returns:create', 'sales:reprint');
  }
  return permissions;
}
