"use strict";

// The caller receives only re-encoded pixels. Filenames, EXIF dates and GPS
// coordinates never enter the diary or the model request.
window.prepareMealPhoto = async function prepareMealPhoto(file) {
  if (!file || file.size === 0 || file.size > 20 * 1024 * 1024) {
    throw new Error("请选择一张小于 20 MB 的餐食图片。");
  }
  if (file.type && !/^image\/(?:jpeg|jpg|png|webp|gif|avif|heic|heif|bmp)$/i.test(file.type)) {
    throw new Error("请选择 JPEG、PNG 或浏览器可读取的照片。");
  }

  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    // Await load instead of relying on createImageBitmap, which is unavailable
    // on some mobile browsers. Unsupported HEIC files can be reselected as JPEG.
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("无法读取这张照片，可换一张或导出为 JPEG。"));
      image.src = url;
    });
    if (!image.width || !image.height || image.width * image.height > 64_000_000) {
      throw new Error("图片尺寸过大或无法读取，请缩小图片后再试。");
    }
    const ratio = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("设备无法处理照片，可直接输入这顿饭的内容。");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.78);
    if (!data.startsWith("data:image/jpeg;base64,") || data.length > 2 * 1024 * 1024) {
      throw new Error("照片转换失败，请选择较小的图片。");
    }
    return { data, width: canvas.width, height: canvas.height };
  } finally {
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
  }
};
