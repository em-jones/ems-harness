/**
 * Pull the ambient `declare module "vscode"` from @types/vscode into the
 * program. tsconfig restricts auto-included `@types` packages via
 * `"types": ["node"]`, so the VS Code typings (which the host provides at
 * runtime, not as a real dependency) would otherwise not be visible to the
 * typechecker. The triple-slash reference makes them resolve without adding
 * `vscode` as a runtime dependency.
 */
/// <reference types="vscode" />
