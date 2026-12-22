// esbuild bundles the dashboard page as a string.
declare module "*.html" {
  const text: string;
  export default text;
}
