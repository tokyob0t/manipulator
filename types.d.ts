declare module "*.html" {
  const bundle: any;
  export default bundle;
}

declare module "*.css" {
  const content: string;
  export default content;
}

declare module "*.svg" {
  const path: string;
  export default path;
}

declare module "*.webmanifest" {
  const path: string;
  export default path;
}

declare module "*.js" {
  const path: string;
  export default path;
}
