declare module '*.sql?raw' {
  const value: string;
  export default value;
}

declare module '*.ts?raw' {
  const value: string;
  export default value;
}

declare module 'cloudflare:test' {
  export const env: import('../src/lib/types').Env;
}

declare module '*.toml?raw' {
  const value: string;
  export default value;
}

declare module "*.html?raw" {
  const content: string;
  export default content;
}
