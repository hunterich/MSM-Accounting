/** The order importer currently understands only these marketplace formats. */
export function assertSupportedOrderImportPlatform(platform: string): void {
  if (platform !== 'SHOPEE' && platform !== 'TIKTOK') {
    throw new Error(`Order imports for ${platform} are not supported. Use a Shopee or TikTok shop.`);
  }
}
