import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { PhotoRecognizer } from 'react-native-vision-camera-ocr-plus';
import { mergePhotoStops, photoStops, type PhotoStop } from './photoStops';

/** Reads the stops in pictures from the phone (screenshots, PNG or JPG), in order. The text is read on the phone; nothing is uploaded. */
export async function readPhotoStops(uris: readonly string[]): Promise<PhotoStop[]> {
  const pages: PhotoStop[][] = [];
  for (const uri of uris) {
    // Drawn upright and saved as a JPEG first: the reader ignores a photo's "rotate me" (EXIF) on Android and wants a plain file.
    const image = await (await ImageManipulator.manipulate(uri).renderAsync()).saveAsync({ compress: 0.95, format: SaveFormat.JPEG });
    pages.push(photoStops(await PhotoRecognizer({ uri: image.uri })));
  }
  return mergePhotoStops(pages);
}
