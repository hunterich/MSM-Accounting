import { ApiError } from './errors';

/** The order importer currently understands only these marketplace formats. */
export function assertSupportedOrderImportPlatform(platform: string): void {
  if (platform !== 'SHOPEE' && platform !== 'TIKTOK') {
    throw new ApiError(`Order imports for ${platform} are not supported. Use a Shopee or TikTok shop.`, 400);
  }
}
