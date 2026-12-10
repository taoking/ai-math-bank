/*
 * Source page images for the prototype (T002).
 * Pages 1 and 2 of samples/7期中药卷--2026年.pdf rendered with PDFKit (1190 x 1683 px).
 * Region boxes are hand-estimated, in percent of the page: { page, x, y, w, h }.
 *
 *   PAGES.image(page)              -> image URL or null (only pages 1, 2 exist in the prototype)
 *   PAGES.regions[questionId]      -> region of the whole question on its page
 *   PAGES.crop(page, rect, width)  -> HTML of a cropped piece of the page (e.g. the original
 *                                    image of a recognized formula), rect in percent
 */
(function () {
  'use strict';

  const W = 1190, H = 1683;
  const IMAGES = { 1: 'assets/pages/page-1.jpg', 2: 'assets/pages/page-2.jpg' };
  const X = 8.5, RW = 83.5; // common left edge and width of question blocks

  const regions = {
    q01: { page: 1, x: X, y: 14.2, w: RW, h: 3.8 },
    q02: { page: 1, x: X, y: 20.6, w: RW, h: 3.0 },
    q03: { page: 1, x: X, y: 27.4, w: RW, h: 5.9 },
    q04: { page: 1, x: X, y: 35.2, w: RW, h: 9.4 },
    q05: { page: 1, x: X, y: 50.6, w: RW, h: 3.2 },
    q06: { page: 1, x: X, y: 57.0, w: RW, h: 3.2 },
    q07: { page: 1, x: X, y: 63.6, w: RW, h: 5.9 },
    q08: { page: 1, x: X, y: 72.0, w: RW, h: 2.9 },
    q09: { page: 1, x: X, y: 82.6, w: RW, h: 4.4 },
    q10: { page: 2, x: X, y: 6.8, w: RW, h: 7.8 },
    q11: { page: 2, x: X, y: 19.0, w: RW, h: 9.8 },
    r15: { page: 2, x: X, y: 29.6, w: RW, h: 6.2 }, // review-only item (not in the bank yet)
    q12: { page: 2, x: X, y: 39.6, w: RW, h: 8.2 },
    q13: { page: 2, x: X, y: 61.8, w: RW, h: 12.2 },
  };

  function image(page) { return IMAGES[page] || null; }

  // Crop a piece of a page image into a box `width` px wide (height follows the crop ratio).
  function crop(page, r, width) {
    const src = image(page);
    if (!src) return '';
    const cw = r.w / 100 * W, ch = r.h / 100 * H;
    const boxH = Math.round(width * ch / cw);
    const imgW = width / (r.w / 100);
    const imgH = imgW * H / W;
    return '<span class="page-crop" style="width:' + width + 'px;height:' + boxH + 'px">' +
      '<img src="' + src + '" alt="原文片段" style="width:' + imgW.toFixed(1) + 'px;height:' + imgH.toFixed(1) +
      'px;left:' + (-r.x / 100 * imgW).toFixed(1) + 'px;top:' + (-r.y / 100 * imgH).toFixed(1) + 'px"></span>';
  }

  window.PAGES = { width: W, height: H, count: 27, image: image, regions: regions, crop: crop };
})();
