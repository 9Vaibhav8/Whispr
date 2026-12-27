// Keep selection order and wait for in-flight requests before enabling a retry.
export async function uploadImages(images, upload) {
  const results = [];
  const selected = images.filter(image => image.publicId || image.file);
  for (let i = 0; i < selected.length; i += 3) {
    const batch = await Promise.allSettled(selected.slice(i, i + 3).map(async image => {
      const { url, publicId, uploadedBy, file } = image;
      return publicId ? { url, publicId, uploadedBy } : upload(file);
    }));
    const failure = batch.find(item => item.status === 'rejected');
    if (failure) throw failure.reason;
    results.push(...batch.map(item => item.value));
  }
  return results;
}
