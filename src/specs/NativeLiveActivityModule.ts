import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
    startActivity(deadlineMs: number, urgency: string, safeScore: number, checkInEnabled: boolean): void;
    updateActivity(deadlineMs: number, urgency: string, safeScore: number, checkInEnabled: boolean): void;
    endActivity(): void;
    consumePendingWidgetCheckIn(): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('LiveActivityModule');