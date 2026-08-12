#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(RFTScanModule, NSObject)
RCT_EXTERN_METHOD(startBLEScan)
RCT_EXTERN_METHOD(stopBLEScan)
RCT_EXTERN_METHOD(disconnectBLE)
RCT_EXTERN_METHOD(getBLEStatus)
RCT_EXTERN_METHOD(connectToPeripheral:(NSString *)id)
@end
