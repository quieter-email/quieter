import {
  getMultipartBoundary,
  parseMultipart,
} from "@mjackson/multipart-parser";

export const readBlobBytes = async (blob: Blob): Promise<ArrayBuffer> => {
  if (typeof blob.arrayBuffer === "function") {
    return await blob.arrayBuffer();
  }
  // oxlint-disable-next-line promise/avoid-new -- Native FileReader exposes events only.
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read the file."));
      }
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("Could not read the file."));
    });
    // oxlint-disable-next-line unicorn/prefer-blob-reading-methods -- Native Blob instances without arrayBuffer need FileReader.
    reader.readAsArrayBuffer(blob);
  });
};

export const normalizeMobileResponse = (response: Response) => {
  const type = response.headers.get("content-type");
  if (type?.startsWith("multipart/form-data") !== true) {
    return response;
  }
  const boundary = getMultipartBoundary(type);
  if (!boundary) {
    throw new Error("Missing multipart boundary.");
  }

  // Expo's formData() only decodes URL-encoded bodies. Use native blob slices
  // because React Native cannot construct a Blob from a typed array.
  return Object.assign(response, {
    async formData() {
      const body = await response.blob();
      const bytes = new Uint8Array(await readBlobBytes(body));
      const form = new FormData();
      for (const part of parseMultipart(bytes, {
        boundary,
        maxFileSize: body.size,
      })) {
        if (!part.name) {
          throw new Error("Unnamed multipart entry.");
        }
        if (!part.isFile) {
          form.append(part.name, part.text);
          continue;
        }
        const [view] = part.content;
        if (
          view === undefined ||
          view.buffer !== bytes.buffer ||
          view.byteLength !== part.size
        ) {
          throw new Error("Invalid attachment data.");
        }
        form.append(
          part.name,
          body.slice(
            view.byteOffset,
            view.byteOffset + view.byteLength,
            part.mediaType
          ),
          part.filename
        );
      }
      return form;
    },
  });
};
