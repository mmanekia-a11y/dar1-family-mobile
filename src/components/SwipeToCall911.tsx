import React, { useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Animated,
    PanResponder,
    Dimensions,
    Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { call911 } from '../utils/emergencyCall';

const { width } = Dimensions.get('window');
// Assume some padding, so the usable width for swiping is roughly screenWidth - 80
const USABLE_WIDTH = width - 80;
const BUTTON_WIDTH = 60;
const SWIPE_THRESHOLD = USABLE_WIDTH - BUTTON_WIDTH;

interface Props {
    onSwipeComplete?: () => void;
}

export default function SwipeToCall911({ onSwipeComplete }: Props = {}) {
    const [swiping, setSwiping] = useState(false);

    // We only animate the translation of the circle
    const translateX = useRef(new Animated.Value(0)).current;

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderGrant: () => {
                setSwiping(true);
            },
            onPanResponderMove: (_, gestureState) => {
                // Keep the button within bounds (0 to SWIPE_THRESHOLD)
                const clampedDx = Math.max(0, Math.min(gestureState.dx, SWIPE_THRESHOLD));
                translateX.setValue(clampedDx);
            },
            onPanResponderRelease: (_, gestureState) => {
                // If the user swiped at least 90% of the way
                if (gestureState.dx >= SWIPE_THRESHOLD * 0.9) {
                    // Snap to the end
                    Animated.timing(translateX, {
                        toValue: SWIPE_THRESHOLD,
                        duration: 150,
                        useNativeDriver: true,
                    }).start(() => {
                        initiateEmergencyCall();
                    });
                } else {
                    // Snap back to the beginning
                    Animated.spring(translateX, {
                        toValue: 0,
                        useNativeDriver: true,
                        bounciness: 12,
                    }).start(() => {
                        setSwiping(false);
                    });
                }
            },
        })
    ).current;

    const initiateEmergencyCall = () => {
        if (onSwipeComplete) {
            onSwipeComplete();
            translateX.setValue(0);
            setSwiping(false);
            return;
        }
        Alert.alert(
            'Call 911',
            'Are you sure you want to call emergency services?',
            [
                {
                    text: 'Cancel',
                    style: 'cancel',
                    onPress: () => {
                        Animated.timing(translateX, {
                            toValue: 0,
                            duration: 200,
                            useNativeDriver: true,
                        }).start(() => {
                            setSwiping(false);
                        });
                    },
                },
                {
                    text: 'Call',
                    style: 'destructive',
                    onPress: () => {
                        call911().catch(() => {
                            Alert.alert('Error', 'Unable to make phone call');
                        }).finally(() => {
                            translateX.setValue(0);
                            setSwiping(false);
                        });
                    },
                },
            ]
        );
    };

    // Calculate dynamic opacity for the center text (fades as you swipe)
    const textOpacity = translateX.interpolate({
        inputRange: [0, SWIPE_THRESHOLD * 0.5],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });

    return (
        <View style={styles.outerContainer}>
            <View style={styles.container}>
                {/* Swipeable Button */}
                <Animated.View
                    style={[
                        styles.swipeButton,
                        {
                            transform: [{ translateX }],
                        },
                    ]}
                    {...panResponder.panHandlers}>
                    <Icon name="phone" size={28} color="#fff" />
                </Animated.View>

                {/* Text */}
                <Animated.View style={[styles.textContainer, { opacity: textOpacity }]} pointerEvents="none">
                    <Text style={styles.text}>Swipe to Call 911</Text>
                </Animated.View>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    outerContainer: {
        width: '100%',
        paddingHorizontal: 20,
    },
    container: {
        height: 70,
        backgroundColor: '#1e293b',
        borderRadius: 35, // Fully rounded pill shape
        position: 'relative',
        justifyContent: 'center',
        borderWidth: 2,
        borderColor: '#ef4444',
    },
    swipeButton: {
        position: 'absolute',
        left: 3, // slightly inset
        width: 60,
        height: 60,
        borderRadius: 30,
        backgroundColor: '#ef4444',
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#ef4444',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.5,
        shadowRadius: 8,
        elevation: 8,
        zIndex: 2,
    },
    textContainer: {
        ...StyleSheet.absoluteFillObject,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1,
    },
    text: {
        color: '#f8fafc',
        fontSize: 16,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1,
        marginLeft: 8,
    },
});
