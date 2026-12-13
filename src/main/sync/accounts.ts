// The sync accounts as the main process sees them. The saved list is read once at startup by
// `settings/snapshot.ts` and kept in the settings mirror, which the renderer replaces whenever it
// sends its list. Every account is rebuilt from known fields; the secret is never part of it. The
// cleaning rules live in `shared/sync/accountRefs.ts` and are re-exported here. No Electron imports.
export {
  cleanAccountRef,
  cleanAccountRefs,
  isAccountId,
  userServerUrl,
  userServerUrlFor
} from '../../shared/sync/accountRefs'
