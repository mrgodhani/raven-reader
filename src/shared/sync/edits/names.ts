// What a service allows in a folder's name (rule 30 of SPEC-sync-manage-feeds), whatever other
// names are in use. The dialogs ask through `folderNameProblem`, an adapter before it sends one.
import type { ManageRules } from '../services'

const escapedBytes = (name: string): number =>
  new TextEncoder().encode(
    name.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? '&quot;')
  ).length

function isTooLong({ folderName }: ManageRules, name: string): boolean {
  if (!folderName) return false
  const length = folderName.unit === 'characters' ? [...name].length : escapedBytes(name)
  return length > folderName.max
}

/** Why the service couldn't use this name for any folder, or null. */
export function unusableName(
  rules: ManageRules,
  name: string
): 'name-empty' | 'name-too-long' | 'name-comma' | null {
  if (name.trim() === '') return 'name-empty'
  if (isTooLong(rules, name.trim())) return 'name-too-long'
  return rules.folderName && !rules.folderName.commas && name.includes(',') ? 'name-comma' : null
}
