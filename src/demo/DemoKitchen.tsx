import { SQLiteProvider } from 'expo-sqlite';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { Text, View } from 'react-native';

import { Action } from '@/components/Controls';
import { page } from '@/components/Page';

import { seedDemo } from './kitchen';

const Demo = createContext({ active: false, switchKitchen: (_active: boolean) => {} });

export function DemoKitchen({ children }: { children: ReactNode }) {
  const [active, switchKitchen] = useState(false);
  return (
    <Demo.Provider value={{ active, switchKitchen }}>
      {active ? (
        <SQLiteProvider databaseName=":memory:" options={{ useNewConnection: true }} onInit={seedDemo}>
          <Text style={page.note}>Demo kitchen · Temporary data</Text>
          {children}
        </SQLiteProvider>
      ) : children}
    </Demo.Provider>
  );
}

export function DemoControls() {
  const { active, switchKitchen } = useContext(Demo);
  const [confirm, setConfirm] = useState(false);
  if (confirm) return (
    <View style={page.group}>
      <Text style={page.label}>Remove all demo changes and return to your personal kitchen?</Text>
      <View style={page.row}>
        <Action label="Cancel" variant="text" onPress={() => setConfirm(false)} />
        <Action label="Remove Demo" variant="delete" onPress={() => switchKitchen(false)} />
      </View>
    </View>
  );
  return active
    ? <Action label="Remove Sample Data" variant="delete" onPress={() => setConfirm(true)} />
    : <Action label="Load Sample Data" variant="soft" onPress={() => switchKitchen(true)} />;
}
