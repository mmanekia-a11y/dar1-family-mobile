import { IncidentCategory } from '../types';

export interface AIResponse {
  transcription: string;
  actions: string[];
  advice: string[];
}

const MEDICAL_RESPONSES: AIResponse[] = [
  {
    transcription: "Patient is unconscious with shallow breathing. Located in the main lobby area.",
    actions: [
      "> Dispatching nearest EMS unit...\n> UNIT: Ambulance 42\n> ETA: 4.5 minutes",
      "> Alerting trauma center...\n> UNIT: St. Mary's Hospital\n> Preparing emergency bay"
    ],
    advice: [
      "Based on vital signs: Patient requires immediate CPR. Begin chest compressions at 100-120 per minute.",
      "Ensure airway is clear. Position patient on back with head tilted back slightly.",
      "Check for medical alert bracelet or emergency contact information."
    ]
  },
  {
    transcription: "Multiple casualties reported. Approximately 5-6 people with various injuries.",
    actions: [
      "> Dispatching multiple EMS units...\n> UNIT: Ambulance 42, 51, 63\n> ETA: 3-6 minutes",
      "> Requesting on-scene triage coordinator\n> UNIT: Battalion Chief 7\n> ETA: 5 minutes"
    ],
    advice: [
      "Based on visual feed analysis: 3 medical kits are required. Please check vitals of the casualty in the blue jacket immediately.",
      "Establish triage zones: Red (critical), Yellow (urgent), Green (stable).",
      "Assign first responders to most critical patients first."
    ]
  }
];

const FIRE_RESPONSES: AIResponse[] = [
  {
    transcription: "Structure fire detected in main building. Heavy smoke visible from windows.",
    actions: [
      "> Dispatching fire units...\n> UNIT: Engine 4, Engine 7, Ladder 2\n> ETA: 3.2 minutes",
      "> Activating building evacuation protocol\n> UNIT: Security Team Alpha\n> Clearing floors 1-5"
    ],
    advice: [
      "Satellite imagery shows fire originated in northwest corner. Wind direction: SE at 12mph.",
      "Reporting heavy smoke in Zone B. Requesting fire suppression at marked coordinates.",
      "Recommend evacuation of adjacent buildings within 100m radius due to smoke spread."
    ]
  },
  {
    transcription: "Small electrical fire in server room. Sprinklers activated.",
    actions: [
      "> Dispatching specialized fire unit...\n> UNIT: Engine 12 (Electrical)\n> ETA: 4 minutes",
      "> Power grid isolation initiated\n> UNIT: Facilities Team\n> Cutting power to affected zones"
    ],
    advice: [
      "Do NOT use water on electrical fire. CO2 extinguishers recommended.",
      "Ensure all personnel evacuate server room immediately.",
      "Document all equipment damage for insurance purposes."
    ]
  }
];

const SECURITY_RESPONSES: AIResponse[] = [
  {
    transcription: "Unauthorized access detected in restricted area. Individual is acting suspiciously.",
    actions: [
      "> Dispatching security units...\n> UNIT: Security Team Bravo, Delta\n> ETA: 2 minutes",
      "> Locking down affected area\n> UNIT: Access Control System\n> Sectors 3A, 3B secured"
    ],
    advice: [
      "Subject wearing dark clothing, approximately 6ft tall. Last seen heading toward east exit.",
      "Review security camera footage from last 15 minutes for entry point identification.",
      "Maintain safe distance. Do not engage directly. Security personnel en route."
    ]
  },
  {
    transcription: "Medical emergency in progress with potential threat. Person appears agitated and potentially armed.",
    actions: [
      "> Dispatching emergency response...\n> UNIT: Police Unit 42, EMS 18\n> ETA: 3-4 minutes",
      "> Initiating lockdown protocol\n> UNIT: Security Command\n> All exits sealed, safe rooms activated"
    ],
    advice: [
      "Establish perimeter at 50m radius. No personnel should approach without law enforcement.",
      "Identify safe evacuation routes for nearby occupants.",
      "Activate crisis communication protocol for building occupants."
    ]
  }
];

export function getSimulatedAIResponse(category: IncidentCategory, role: 'INITIATOR' | 'RESPONDER' = 'RESPONDER'): AIResponse {
  if (role === 'INITIATOR') {
    switch (category) {
      case 'MEDICAL':
        return {
          transcription: "Emergency reported.",
          actions: ["I have notified emergency medical services. They are receiving your location now."],
          advice: ["Please try to stay calm and take slow, deep breaths. Help is on the way to your location."]
        };
      case 'FIRE':
        return {
          transcription: "Emergency reported.",
          actions: ["The fire department has been alerted and is dispatching units to your location."],
          advice: ["If it is safe to do so, please carefully evacuate the area. Do not use elevators."]
        };
      case 'SECURITY':
      default:
        return {
          transcription: "Emergency reported.",
          actions: ["Security personnel and local authorities have been dispatched."],
          advice: ["Please find a safe, secure place to wait. Keep your phone nearby."]
        };
    }
  }

  let responses: AIResponse[];

  switch (category) {
    case 'MEDICAL':
      responses = MEDICAL_RESPONSES;
      break;
    case 'FIRE':
      responses = FIRE_RESPONSES;
      break;
    case 'SECURITY':
      responses = SECURITY_RESPONSES;
      break;
    default:
      return {
        transcription: "Emergency situation detected. Analyzing...",
        actions: ["> Analyzing incident parameters...\n> Determining optimal response protocol"],
        advice: ["Please provide category selection for optimized response."]
      };
  }

  // Random selection for variety
  const randomIndex = Math.floor(Math.random() * responses.length);
  return responses[randomIndex];
}

export function simulateTranscription(text: string, onUpdate: (chunk: string) => void, onComplete: () => void) {
  const words = text.split(' ');
  let currentIndex = 0;

  const interval = setInterval(() => {
    if (currentIndex < words.length) {
      onUpdate(words[currentIndex] + ' ');
      currentIndex++;
    } else {
      clearInterval(interval);
      onComplete();
    }
  }, 150); // Word by word simulation

  return () => clearInterval(interval);
}
