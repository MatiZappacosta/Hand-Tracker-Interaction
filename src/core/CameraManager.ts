/**
 * FASE 1 — Adquisición de video.
 *
 * Encapsula `getUserMedia` y el ciclo de vida del stream de cámara.
 * NO aplica el espejado: eso lo hace el CSS sobre el <video> (ver index.html).
 */

export interface CameraManagerOptions {
  videoElement: HTMLVideoElement;
  width?: number;
  height?: number;
  facingMode?: 'user' | 'environment';
}

export class CameraManager {
  private stream: MediaStream | null = null;
  private readonly videoElement: HTMLVideoElement;
  private readonly constraints: MediaStreamConstraints;

  constructor(options: CameraManagerOptions) {
    this.videoElement = options.videoElement;
    this.constraints = {
      audio: false,
      video: {
        width: { ideal: options.width ?? 1280 },
        height: { ideal: options.height ?? 720 },
        facingMode: options.facingMode ?? 'user',
      },
    };
  }

  async start(): Promise<void> {
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('navigator.mediaDevices.getUserMedia no está disponible en este contexto');
    }

    this.stream = await navigator.mediaDevices.getUserMedia(this.constraints);
    this.videoElement.srcObject = this.stream;

    await new Promise<void>((resolve, reject) => {
      const onLoaded = (): void => {
        this.videoElement.removeEventListener('loadedmetadata', onLoaded);
        this.videoElement
          .play()
          .then(() => resolve())
          .catch(reject);
      };
      this.videoElement.addEventListener('loadedmetadata', onLoaded);
      this.videoElement.addEventListener(
        'error',
        () => reject(new Error('error al cargar el video')),
        { once: true },
      );
    });
  }

  stop(): void {
    if (!this.stream) return;
    this.stream.getTracks().forEach((track) => track.stop());
    this.videoElement.srcObject = null;
    this.stream = null;
  }

  get isRunning(): boolean {
    return this.stream !== null;
  }

  get videoWidth(): number {
    return this.videoElement.videoWidth;
  }

  get videoHeight(): number {
    return this.videoElement.videoHeight;
  }
}
