import test from 'node:test';
import assert from 'node:assert/strict';
import {menuGroups,menuPages} from '../src/menus.ts';

test('两级导航按分组和页面排序，路由候选只包含有路径的二级页面',()=>{
 const menus=[
  {key:'system',label:'系统管理',path:null,parent_key:null,sort_order:20,enabled:true,permission:null},
  {key:'monitor',label:'运行监控',path:null,parent_key:null,sort_order:10,enabled:true,permission:null},
  {key:'users',label:'用户',path:'/users',parent_key:'system',sort_order:1,enabled:true,permission:'menu.users'},
  {key:'devices',label:'设备',path:'/devices',parent_key:'monitor',sort_order:2,enabled:true,permission:'menu.devices'},
  {key:'overview',label:'总览',path:'/',parent_key:'monitor',sort_order:1,enabled:true,permission:'menu.overview'},
 ];
 assert.deepEqual(menuGroups(menus).map(group=>[group.key,group.children.map(menu=>menu.key)]),[['monitor',['overview','devices']],['system',['users']]]);
 assert.deepEqual(menuPages(menus).map(menu=>menu.path),['/','/devices','/users']);
 assert.equal(menus[0].key,'system');
});

test('禁用父组、禁用子页、空组和孤立子页不产生导航或路由候选',()=>{
 const menus=[
  {key:'disabled',path:null,parent_key:null,sort_order:0,enabled:false},
  {key:'empty',path:null,parent_key:null,sort_order:1,enabled:true},
  {key:'hidden-child',path:'/hidden',parent_key:'disabled',sort_order:0,enabled:true},
  {key:'disabled-child',path:'/disabled',parent_key:'empty',sort_order:0,enabled:false},
  {key:'orphan',path:'/orphan',parent_key:'missing',sort_order:0,enabled:true},
 ];
 assert.deepEqual(menuGroups(menus),[]);
 assert.deepEqual(menuPages(menus),[]);
});
