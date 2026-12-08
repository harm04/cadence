import { deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** A solid-colour PNG generated in code (no image files are committed). */
export function makePng(w: number, h: number, rgb: [number, number, number] = [30, 90, 60]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Fills the Offer letter settings card with fake data and uploads a generated logo and signature. */
export async function completeOfferSettings(page: Page) {
  await page.goto('/hiring/settings');
  const card = page.getByTestId('offer-letter-settings');
  await card.locator('input[name=company_name]').fill('Sample Company');
  await card.locator('input[name=company_email]').fill('sender@example.com');
  await card.locator('input[name=company_phone]').fill('+00 00000 00000');
  await card.locator('input[name=company_website]').fill('https://example.com');
  await card.locator('textarea[name=company_address]').fill('Sample City, Sample State');
  await card.locator('input[name=signatory_name]').fill('Asha Sample');
  await card.locator('input[name=signatory_title]').fill('Director');
  await card.getByRole('button', { name: 'Save details' }).click();
  await expect(page.locator('.toasts .toast').last()).toBeVisible();
  for (const kind of ['logo', 'signature'] as const) {
    await card.getByTestId(`file-${kind}`).setInputFiles({ name: `${kind}.png`, mimeType: 'image/png', buffer: makePng(200, 120) });
    await expect(card.getByTestId(`image-${kind}`).locator('img')).toBeVisible();
  }
}
