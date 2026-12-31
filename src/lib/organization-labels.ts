import type { Organization } from '@/types/organization'

function normalized(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export interface OrganizationEntry {
  id: string
  name: string
  label: string
}

// Two organizations may share a name (they belong to different people). When one person sees two with
// the same name, the role and a short piece of the id tell them apart, so nobody picks the wrong one.
export function organizationLabels(organizations: Organization[]): OrganizationEntry[] {
  const counts = new Map<string, number>()

  for (const item of organizations) {
    const key = normalized(item.name)

    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return organizations.map((item) => ({
    id: item.id,
    name: item.name,
    label:
      (counts.get(normalized(item.name)) ?? 0) > 1
        ? `${item.role} · ${item.id.slice(0, 8)}`
        : item.role,
  }))
}
