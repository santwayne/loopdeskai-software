/** @type {import('next').NextConfig} */
const nextConfig = {
  // This app doesn't use next/image, and the built-in image-optimization
  // route has a known critical AVIF RCE (GHSA-2xp9-vwfh-vxw4) not yet
  // patched in the 14.x line. Kept off on Next 15 too: fewer moving parts.
  images: { unoptimized: true },
};

export default nextConfig;
