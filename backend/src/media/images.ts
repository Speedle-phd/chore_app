import { randomUUID } from 'node:crypto'
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

/** Where a kind of image lives: its public URL prefix and the size it is stored at (cover crop). */
/** `inside` keeps the whole picture (receipts must stay readable); `cover` crops to the size. */
export type ImageKind = { urlPrefix: string; width: number; height: number; fit?: 'cover' | 'inside'; quality?: number }

export const AVATAR_IMAGES: ImageKind = { urlPrefix: '/uploads/avatars/', width: 512, height: 512 }
/** 4:3, wide enough for a full-width recipe photo on desktop. App choice. */
export const RECIPE_IMAGES: ImageKind = { urlPrefix: '/uploads/recipes/', width: 1200, height: 900 }
/**
 * Receipts: not public; stored by file name only and served through the household's money route.
 * Up to 1600 px, never cropped or enlarged. App choice.
 */
export const RECEIPT_IMAGES: ImageKind = { urlPrefix: '', width: 1600, height: 1600, fit: 'inside', quality: 80 }

/** Decodes, re-encodes and stores an image as WebP; returns its public URL. */
export async function saveImage(buffer: Buffer, directory: string, kind: ImageKind): Promise<string> {
   await mkdir(directory, { recursive: true })
   const filename = `${randomUUID()}.webp`
   // Re-encoding strips metadata and anything that isn't image data.
   await sharp(buffer, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(kind.width, kind.height, kind.fit === 'inside' ? { fit: 'inside', withoutEnlargement: true } : { fit: 'cover', position: 'centre' })
      .webp({ quality: kind.quality ?? 85 })
      .toFile(path.join(directory, filename))
   return `${kind.urlPrefix}${filename}`
}

/** Deletes a stored image by its public URL. Missing files and foreign URLs are ignored. */
export async function deleteImage(url: string | null | undefined, directory: string, kind: ImageKind) {
   if (!url?.startsWith(kind.urlPrefix)) return
   // basename() keeps a crafted URL from escaping the directory.
   await unlink(path.join(directory, path.basename(url))).catch(() => undefined)
}
