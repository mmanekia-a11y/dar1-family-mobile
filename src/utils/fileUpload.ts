import { launchCamera, launchImageLibrary, type Asset } from 'react-native-image-picker';

export interface UploadedFile {
    url: string;
    name: string;
    type: string;
    size: number;
}

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

export async function selectImageFile(): Promise<UploadedFile | null> {
    const result = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.8,
        maxWidth: 1920,
        maxHeight: 1080,
    });

    if (result.didCancel || !result.assets || result.assets.length === 0) {
        return null;
    }

    const asset = result.assets[0];
    return processAsset(asset);
}

export async function selectVideoFile(): Promise<UploadedFile | null> {
    const result = await launchImageLibrary({
        mediaType: 'video',
    });

    if (result.didCancel || !result.assets || result.assets.length === 0) {
        return null;
    }

    const asset = result.assets[0];
    return processAsset(asset);
}

export async function capturePhoto(): Promise<UploadedFile | null> {
    const result = await launchCamera({
        mediaType: 'photo',
        quality: 0.8,
        maxWidth: 1920,
        maxHeight: 1080,
    });

    if (result.didCancel || !result.assets || result.assets.length === 0) {
        return null;
    }

    const asset = result.assets[0];
    return processAsset(asset);
}

function processAsset(asset: Asset): UploadedFile | null {
    if (!asset.uri) {
        throw new Error('No URI in selected file');
    }

    const size = asset.fileSize || 0;
    if (size > MAX_FILE_SIZE) {
        throw new Error(`File too large. Maximum size is 50MB`);
    }

    return {
        url: asset.uri,
        name: asset.fileName || 'uploaded-file',
        type: asset.type || 'application/octet-stream',
        size: size,
    };
}
