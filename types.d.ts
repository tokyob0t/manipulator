declare module "*.html" {
  const bundle: any;
  export default bundle;
}

declare module "*.css" {
  const content: string;
  export default content;
}
