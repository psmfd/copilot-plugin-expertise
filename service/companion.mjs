import { createAdapterAuthorizer } from "./adapter-auth.mjs";
import { createAdapterGateway } from "./adapter-gateway.mjs";
import { createAdapterServer } from "./adapter-server.mjs";
import { createDraftStore } from "./draft-store.mjs";
import { createExpertiseSearch } from "./expertise-search.mjs";
import { createSearchIndex } from "./search-index.mjs";

// All inputs are supplied by the protected service launcher, never by an
// adapter. This composition does not itself establish a protected launcher.
export function createCompanionService({ db, credentialRecords, tls, embeddingProvider = null, embeddingPolicy }) {
  if (!tls || !tls.cert || !tls.key) throw new Error("Protected TLS identity required.");
  const authorizer = createAdapterAuthorizer(credentialRecords);
  const drafts = createDraftStore(db);
  const index = createSearchIndex(db);
  const gateway = createAdapterGateway({
    authorizer, drafts, search: createExpertiseSearch(index, embeddingProvider, embeddingPolicy),
    read: (request) => index.readApproved(request),
  });
  return createAdapterServer(gateway, { tls });
}
