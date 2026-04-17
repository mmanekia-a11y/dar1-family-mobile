import { NativeEventEmitter, NativeModules } from 'react-native';

const { EmergencyIntentModule } = NativeModules;

export const EmergencyIntentEmitter = EmergencyIntentModule 
  ? new NativeEventEmitter(EmergencyIntentModule) 
  : null;

export default EmergencyIntentModule;
