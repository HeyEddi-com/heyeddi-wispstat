export function patchWranglerToml(
  toml: string,
  options: { coreId: string; ingestId: string; kvId: string; coreDatabaseIdVar?: boolean; enableR2?: boolean }
): string;
