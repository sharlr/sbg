/** @type {import('next').NextConfig} */
export default {
  output: 'standalone',
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  // Security headers (CSP, frame, referrer, permissions) are set once at the edge in infrastructure/nginx/sbg.conf.
};
