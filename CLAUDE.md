# kubernetic-idp

Kubernetes-native IDP ("Retool for infrastructure"). Currently UI-only: `ui/`
runs against an in-memory fake backend and ships as Storybook. The Go backend
will live in a sibling folder and embed the built UI.

- **Everything is a Kubernetes resource.** The IDP's own screens, list views,
  actions, forms and permissions are CRs in `idp.kubernetic.io/v1alpha1`
  (`Page`, `ResourceView`, `ResourceForm`, `AccessPolicy`, `Cluster`, `Theme`) on the hub
  cluster. Do not hard-code per-resource-type UI; extend the CRDs instead.
- The only coded screens are generic (page renderer, any-type list/detail, form
  runner, cluster explorer, Studio). New screens are Page CRs in
  `ui/src/api/fake/seed/idp/pages.yaml`.
- IDP CRD types live in `ui/src/api/idp.ts`; keep them and the seed YAML in step.
- `ui/src/api/client.ts` is the backend seam; the fake in `ui/src/api/fake/`
  must keep behaving like the real API (fan-out, 403/404/409/422/503, controllers).
- Stories run against the fake backend. Use `parameters.persona`,
  `parameters.fakeBackend`, `parameters.route`/`routePath`.
- `pnpm typecheck` and `pnpm build-storybook` must pass.
