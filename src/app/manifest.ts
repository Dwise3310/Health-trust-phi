import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Sure Health",
    short_name: "Sure Health",
    description: "Your Sure Health member desk at Eastern Ryse Specialist Hospital.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f4ede2",
    theme_color: "#f4ede2",
    icons: [
      {
        src: "/favicon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
