import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Multipart audio needs room to reach the transcription route's 3 MB cap.
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
