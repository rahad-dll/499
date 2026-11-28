import { ParseFilePipe } from '@nestjs/common';
import { unlink } from 'fs/promises';

/**
 * Same checks and errors as ParseFilePipe, but photos already saved to disk are deleted
 * when a check fails, so rejected uploads do not pile up in uploads/.
 */
export class PhotoFilePipe extends ParseFilePipe {
  async transform(value: unknown): Promise<unknown> {
    try {
      return await super.transform(value);
    } catch (error) {
      const files = (Array.isArray(value) ? value : [value]) as (Express.Multer.File | undefined)[];
      await Promise.all(files.filter((f) => f?.path).map((f) => unlink(f!.path).catch(() => undefined)));
      throw error;
    }
  }
}
