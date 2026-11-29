// Bundled sample media is stored in the library as "sample:<path>" references, so a persisted
// library keeps working across dev and production builds whose asset URLs differ.

const files = import.meta.glob('../assets/sample/**/*.{webp,wav}', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>

const byRef = new Map(
  Object.entries(files).map(([path, url]) => [path.replace('../assets/sample/', 'sample:'), url])
)

export function resolveAsset(ref: string | undefined): string | undefined {
  if (!ref) return undefined
  if (!ref.startsWith('sample:')) return ref
  return byRef.get(ref)
}
