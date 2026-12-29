import type { NextConfig } from "next";

const vercelSettlementPreview = process.env.VERCEL_ENV === "preview" &&
  process.env.VERCEL_GIT_COMMIT_REF === "feat/settlement-monitoring-accrual";
const localSettlementPreview = process.env.VERCEL !== "1" &&
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_SETTLEMENT_PREVIEW === "1";

const productionSettlement = process.env.VERCEL_ENV === "production" && process.env.SETTLEMENT_SCHEDULE_UI_ENABLED === "1";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_SETTLEMENT_PREVIEW: vercelSettlementPreview || localSettlementPreview || productionSettlement ? "1" : "0",
    NEXT_PUBLIC_SETTLEMENT_PRODUCTION: productionSettlement ? "1" : "0",
  },
  // Performance Optimizations
  compress: true,
  poweredByHeader: false,
  // ExcelJS server-side stream reader has optional transport adapters. Keep Node entry external.
  serverExternalPackages: ['exceljs'],

  // React Optimizations
  reactStrictMode: false,

  // Image Optimization
  images: {
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 3600,
  },

  // Turbopack
  turbopack: {},

  // Experimental Performance Features
  experimental: {
    optimizeCss: true,
    optimizePackageImports: [
      'lucide-react',
      'xlsx',
      'recharts',
      'gsap',
      'animejs',
      '@radix-ui/react-dialog',
      '@radix-ui/react-dropdown-menu',
    ],
  },

  // Strip all console.* in production builds (error/warn kept)
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? {
      exclude: ['error', 'warn'],
    } : false,
  },
  
  // Webpack optimizations
  webpack: (config, { dev, isServer }) => {
    // Only in production and client-side
    if (!dev && !isServer) {
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          chunks: 'all',
          cacheGroups: {
            default: false,
            vendors: false,
            // Vendor chunk
            vendor: {
              name: 'vendor',
              chunks: 'all',
              test: /node_modules/,
              priority: 20,
            },
            // Separate large Excel libraries
            excelLibs: {
              test: /[\\/]node_modules[\\/](exceljs|xlsx)[\\/]/,
              name: 'excel-libs',
              chunks: 'async',
              priority: 30,
            },
          },
        },
      };
    }
    return config;
  },
};

export default nextConfig;
