#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(WatchBridgeModule, RCTEventEmitter)

RCT_EXTERN_METHOD(sendIncidentUpdate:(NSDictionary *)payload)
RCT_EXTERN_METHOD(sendSafeModeState:(BOOL)active)

@end
