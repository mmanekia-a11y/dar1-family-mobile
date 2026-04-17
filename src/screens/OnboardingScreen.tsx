import React, { useRef, useState, useMemo } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Dimensions,
    TouchableOpacity,
    ScrollView,
    StatusBar,
    Animated,
    Platform,
    Linking,
    Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { saveOnboardingComplete } from '../utils/storage';
import { useTheme } from '../contexts/ThemeContext';

const { width } = Dimensions.get('window');

type RootStackParamList = {
    Onboarding: undefined;
    Idle: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'Onboarding'>;

const STEPS = [
    {
        icon: 'shield',
        title: 'Welcome to Mantle',
        subtitle: 'AI-Powered Emergency Response',
        description:
            'Mantle uses artificial intelligence to help you report emergencies faster and get the right help sooner.',
        color: '#3b82f6',
    },
    {
        icon: 'mic',
        title: 'Report in Seconds',
        subtitle: 'Voice, Text, or One Tap',
        description:
            'Speak to describe the emergency, type the details, or tap a category button. Our AI instantly analyzes and dispatches the right resources.',
        color: '#8b5cf6',
    },
    {
        icon: 'verified-user',
        title: 'You\'re Protected',
        subtitle: 'Real-Time AI Guidance',
        description:
            'Receive live advice, track responder locations, follow step-by-step procedures, and swipe to call 911 at any time.',
        color: '#10b981',
    },
];

export default function OnboardingScreen({ navigation }: Props) {
    const scrollRef = useRef<ScrollView>(null);
    const [currentStep, setCurrentStep] = useState(0);
    const dotAnim = useRef(new Animated.Value(0)).current;
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const handleScroll = (event: any) => {
        const page = Math.round(event.nativeEvent.contentOffset.x / width);
        setCurrentStep(page);
    };

    const goToStep = (step: number) => {
        scrollRef.current?.scrollTo({ x: step * width, animated: true });
        setCurrentStep(step);
    };

    const handleGetStarted = async () => {
        await saveOnboardingComplete();
        navigation.replace('Idle');
    };

    const handleSkip = async () => {
        await saveOnboardingComplete();
        navigation.replace('Idle');
    };

    const isLastStep = currentStep === STEPS.length - 1;

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Skip button */}
            {!isLastStep && (
                <TouchableOpacity style={styles.skipButton} onPress={handleSkip}>
                    <Text style={styles.skipText}>Skip</Text>
                </TouchableOpacity>
            )}

            {/* Pages */}
            <ScrollView
                ref={scrollRef}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={handleScroll}
                scrollEventThrottle={16}>
                {STEPS.map((step, index) => (
                    <View key={index} style={[styles.page, { width }]}>
                        <View style={[styles.iconCircle, { backgroundColor: `${step.color}15` }]}>
                            <View style={[styles.iconInner, { backgroundColor: `${step.color}25` }]}>
                                <Icon name={step.icon} size={60} color={step.color} />
                            </View>
                        </View>
                        <Text style={styles.title}>{step.title}</Text>
                        <Text style={[styles.subtitle, { color: step.color }]}>
                            {step.subtitle}
                        </Text>
                        <Text style={styles.description}>{step.description}</Text>
                    </View>
                ))}
            </ScrollView>

            {/* Bottom Section */}
            <View style={styles.bottomContainer}>
                {/* Dots */}
                <View style={styles.dots}>
                    {STEPS.map((_, index) => (
                        <View
                            key={index}
                            style={[
                                styles.dot,
                                currentStep === index
                                    ? [styles.dotActive, { backgroundColor: STEPS[currentStep].color }]
                                    : styles.dotInactive,
                            ]}
                        />
                    ))}
                </View>

                {/* Action Button */}
                {isLastStep ? (
                    <TouchableOpacity
                        style={[styles.getStartedButton, { backgroundColor: STEPS[currentStep].color }]}
                        onPress={handleGetStarted}>
                        <Text style={styles.getStartedText}>Get Started</Text>
                        <Icon name="arrow-forward" size={20} color="#fff" />
                    </TouchableOpacity>
                ) : (
                    <TouchableOpacity
                        style={[styles.nextButton, { borderColor: STEPS[currentStep].color }]}
                        onPress={() => goToStep(currentStep + 1)}>
                        <Text style={[styles.nextText, { color: STEPS[currentStep].color }]}>
                            Next
                        </Text>
                        <Icon name="arrow-forward" size={18} color={STEPS[currentStep].color} />
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        skipButton: {
            position: 'absolute',
            top: 60,
            right: 20,
            zIndex: 10,
            paddingVertical: 8,
            paddingHorizontal: 16,
        },
        skipText: {
            fontSize: 15,
            color: colors.textMuted,
            fontWeight: '600',
        },
        page: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 40,
        },
        iconCircle: {
            width: 160,
            height: 160,
            borderRadius: 80,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 40,
        },
        iconInner: {
            width: 120,
            height: 120,
            borderRadius: 60,
            alignItems: 'center',
            justifyContent: 'center',
        },
        title: {
            fontSize: 28,
            fontWeight: 'bold',
            color: colors.text,
            textAlign: 'center',
            marginBottom: 8,
        },
        subtitle: {
            fontSize: 16,
            fontWeight: '700',
            textAlign: 'center',
            marginBottom: 20,
        },
        description: {
            fontSize: 15,
            color: colors.textSecondary,
            textAlign: 'center',
            lineHeight: 22,
        },
        bottomContainer: {
            paddingHorizontal: 40,
            paddingBottom: 50,
            alignItems: 'center',
        },
        dots: {
            flexDirection: 'row',
            marginBottom: 30,
            gap: 8,
        },
        dot: {
            height: 8,
            borderRadius: 4,
        },
        dotActive: {
            width: 24,
        },
        dotInactive: {
            width: 8,
            backgroundColor: colors.borderStrong,
        },
        getStartedButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            paddingVertical: 18,
            borderRadius: 16,
            gap: 8,
        },
        getStartedText: {
            fontSize: 17,
            fontWeight: 'bold',
            color: '#fff',
        },
        nextButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            paddingVertical: 18,
            borderRadius: 16,
            borderWidth: 2,
            gap: 6,
        },
        nextText: {
            fontSize: 17,
            fontWeight: 'bold',
        },
    });
}
