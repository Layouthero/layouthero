/** The addresses of the picture encoders, from the build (encoderAssets.ts). */
declare module "virtual:lh-encoders" {
  const urls: Record<"jpg" | "webp" | "avif", string>;
  export default urls;
}
