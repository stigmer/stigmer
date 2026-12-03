/**
 * The shop's Next.js settings. Its library files import each other with a
 * `.js` extension (`./orders.js`), as the order desk's Node script needs
 * them to; webpack reads such an import as the `.ts` file beside it.
 */
const nextConfig = {
  webpack(config) {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};

export default nextConfig;
