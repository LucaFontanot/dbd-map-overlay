<template>
  <div class="pa-6">
    <v-list class="bg-transparent pa-0" lines="two">
      <v-list-item class="px-0">
        <v-list-item-title>OBS Browser Source</v-list-item-title>
        <v-list-item-subtitle>Shows the map in OBS with a transparent background, without capturing a window.</v-list-item-subtitle>
        <template #append>
          <v-switch :model-value="enabled" aria-label="OBS Browser Source"
                    @update:model-value="v => save('obsServer', !!v)"/>
        </template>
      </v-list-item>
    </v-list>

    <v-row class="mt-2">
      <v-col cols="12" md="7">
        <div class="label">Reachable from</div>
        <v-select :model-value="host" :items="hosts" hide-details aria-label="Reachable from"
                  prepend-inner-icon="mdi-lan" @update:model-value="v => save('obsHost', v)"/>
        <div class="text-caption opacity-60 mt-2">Keep “This PC only” unless OBS runs on another PC.</div>
      </v-col>
      <v-col cols="12" md="5">
        <div class="label">Port</div>
        <v-text-field v-model="port" type="number" min="1024" max="65535" aria-label="Port"
                      prepend-inner-icon="mdi-ethernet" :error-messages="portError" hide-details="auto"
                      @blur="savePort" @keydown.enter="savePort"/>
        <div class="text-caption opacity-60 mt-2">Default 4747. After a change, update the link in OBS.</div>
      </v-col>
    </v-row>

    <v-alert v-if="host !== LOCAL" type="warning" class="mt-5">
      Any device on the same network can open the link and see the map you are showing. There is no password.
      Your firewall may ask to allow the app.
    </v-alert>

    <v-alert v-if="enabled && status.state === 'error'" type="error" class="mt-5" title="The OBS link is not working">
      {{ status.message }}
      <template #append>
        <v-btn variant="tonal" @click="save('obsServer', true)">Retry</v-btn>
      </template>
    </v-alert>

    <template v-if="enabled && status.state === 'on'">
      <div class="label mt-5">Link for OBS</div>
      <v-text-field v-for="(url, i) in status.urls" :key="url" :model-value="url" readonly hide-details class="mb-2"
                    :aria-label="`Link ${i + 1}`" prepend-inner-icon="mdi-link-variant" @focus="$event.target.select()">
        <template #append-inner>
          <v-btn variant="tonal" size="small" prepend-icon="mdi-content-copy" @click="copy(url)">Copy</v-btn>
        </template>
      </v-text-field>
      <div class="text-caption opacity-60">
        <template v-if="status.urls.length > 1">
          Use the first link when OBS is on this PC, one of the others from another PC.
        </template>
        In OBS add a Browser source and paste the link as its URL. The map fits the size of the source.
      </div>
    </template>
  </div>
</template>

<script setup>
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';
import {dbd} from '../../services/bridge';
import {settings} from '../../services/settings';
import {notify} from '../../services/ui';

const LOCAL = '127.0.0.1';
const ANY = '0.0.0.0';

const status = ref({state: 'off', message: '', urls: [], addresses: []});
const enabled = computed(() => settings.get('obsServer') !== false);
const host = computed(() => settings.get('obsHost') || LOCAL);

const hosts = computed(() => {
  const items = [
    {value: LOCAL, title: `This PC only (${LOCAL})`},
    {value: ANY, title: `Any network (${ANY})`},
    ...status.value.addresses.map(a => ({value: a.address, title: `Only ${a.name} (${a.address})`})),
  ];
  // The saved address can be gone (other Wi-Fi, VPN off): keep it readable
  if (!items.some(i => i.value === host.value)) items.push({value: host.value, title: `${host.value} (not available now)`});
  return items;
});

const savedPort = computed(() => settings.get('obsPort') ?? 4747);
const port = ref(String(savedPort.value));
watch(savedPort, (value) => {
  port.value = String(value);
});
const portError = computed(() => {
  const n = Number(port.value);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? '' : 'Use a number from 1024 to 65535';
});

const stopListening = dbd.on('obs-server-status', (value) => {
  status.value = value;
});
onMounted(async () => {
  status.value = await dbd.invoke('obs-server-status');
});
onBeforeUnmount(stopListening);

async function save(key, value) {
  try {
    await settings.set(key, value);
  } catch (e) {
    notify('Could not save the setting', 'error');
  }
}

function savePort() {
  const value = Number(port.value);
  if (!portError.value && value !== savedPort.value) save('obsPort', value);
}

async function copy(url) {
  try {
    await navigator.clipboard.writeText(url);
    notify('Link copied', 'success', 2000);
  } catch (e) {
    notify('Could not copy the link', 'error');
  }
}
</script>

<style scoped>
.label {
  font-size: 0.85rem;
  opacity: 0.75;
  margin-bottom: 6px;
}
</style>
