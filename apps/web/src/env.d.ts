// Settings read when the site is built.
interface ImportMetaEnv {
  /** Address of the pairing server for Send files; see docs/DEPLOY.md. */
  readonly PUBLIC_SIGNAL_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
declare module "*.css?inline" {
  const styles: string;
  export default styles;
}

declare module "*.svg?url" {
  const url: string;
  export default url;
}
