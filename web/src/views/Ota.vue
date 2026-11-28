<script setup lang="ts">
import PageHeading from '../components/PageHeading.vue';
import ManualOta from '../components/ManualOta.vue';
import {useUI} from '../store';
const ui=useUI();
</script>
<template>
 <PageHeading title="升级采集器" note="选择可信版本及设备下发升级，查看升级任务的最新阶段。"/>
 <ManualOta v-if="ui.can('ota.manage')"/>
 <el-empty v-else description="当前用户没有管理升级权限"/>
</template>
